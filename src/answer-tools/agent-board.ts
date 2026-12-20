/** Ephemeral opt-in output board. The protocol is render-only, never an execution channel. */
import { parseBrowserView,type BrowserView } from "./browser-view.js";
import { personalOwner } from "../storage/personal-scope.js";
import { parseTheme, type Theme } from "./appearance.js";
import { randomBytes, timingSafeEqual } from "node:crypto";

import { BoardError, parseBoardDisplay, type BoardDisplay } from "./board-display.js";
export { BoardError, parseBoardBlock, parseBoardDisplay, type BoardDisplay } from "./board-display.js";

export type BoardSnapshot = {
  id: string;
  expiresAt: string;
  version: number;
  display: BoardDisplay | null;
  draft?: unknown;
  homeRevision?: number;
  browserView?:BrowserView;
};
type Listener = { send: (snapshot: BoardSnapshot) => void; done?: () => void };
type Board = {
  profileId: string;
  purpose:"profile"|"weather-view";
  theme?: Theme;
  state: BoardSnapshot;
  expiry: number;
  viewerToken: string;
  agentToken: string;
  listeners: Set<Listener>;
  timer: ReturnType<typeof setTimeout>;
};
const boards = new Map<string, Board>();
const maxBoards = 32,
  ttl = 15 * 60_000;

function destroy(id: string) {
  const board = boards.get(id);
  if (!board) return;
  boards.delete(id);
  clearTimeout(board.timer);
  for (const listener of board.listeners) {
    try {
      listener.done?.();
    } catch {
      /* A disconnected subscriber cannot block cleanup. */
    }
  }
  board.listeners.clear();
}
function get(id: unknown, token: unknown, access: "viewerToken" | "agentToken") {
  const board = typeof id === "string" ? boards.get(id) : undefined;
  if (board && board.expiry <= Date.now()) destroy(board.state.id);
  if (
    !board ||
    board.expiry <= Date.now() ||
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(token) ||
    !timingSafeEqual(Buffer.from(token), Buffer.from(board[access]))
  )
    throw new BoardError("Board not found, expired, or unavailable.", 404);
  return board;
}
const copy = (board: Board) => structuredClone(board.state);
export function createBoard(theme?: unknown, purpose:"profile"|"weather-view"="profile") {
  const preferred = theme === undefined ? undefined : parseTheme(theme);
  // Existing browser sessions are not silently replaced to handle excess demand.
  if (boards.size >= maxBoards) throw new BoardError("Too many boards are open. Close one or try again shortly.", 429);
  const id = randomBytes(16).toString("base64url"),
    viewerToken = randomBytes(32).toString("base64url"),
    agentToken = randomBytes(32).toString("base64url");
  const expiry = Date.now() + ttl,
    expiresAt = new Date(expiry).toISOString();
  const timer = setTimeout(() => destroy(id), ttl);
  timer.unref();
  boards.set(id, {
    profileId: personalOwner(),
    purpose,
    ...(preferred === undefined ? {} : { theme: preferred }),
    state: { id, version: 0, expiresAt, display: null },
    expiry,
    viewerToken,
    agentToken,
    listeners: new Set(),
    timer,
  });
  return { id, viewerToken, agentToken, expiresAt };
}
/** Only the viewer can update its preference; agents may request one-off render overrides. */
export function updateBoardTheme(id: unknown, viewerToken: unknown, theme: unknown) {
  const board = get(id, viewerToken, "viewerToken");
  board.theme = parseTheme(theme);
}
export function getBoardTheme(id: unknown, key: unknown) {
  if (typeof id !== "string" || !boards.has(id)) return undefined;
  // A shared gateway token must not read the preference of an unrelated board.
  try {
    return profileBoard(id,key).theme;
  } catch (error) {
    if (error instanceof BoardError) return undefined;
    throw error;
  }
}
function profileBoard(id:unknown,token:unknown) {
  const board=get(id,token,"agentToken");
  if(board.purpose!=="profile") throw new BoardError("This pairing only allows weather views.",403);
  return board;
}
export function authorizeBoardAgent(id: unknown, token: unknown) {
  profileBoard(id, token);
}
export function authorizeBrowserView(id:unknown,token:unknown) {
  const board=get(id,token,"agentToken");
  if(board.purpose!=="weather-view") throw new BoardError("Pair the weather tab first.",403);
  return true;
}
export function isBrowserViewBoard(id:unknown) {
  return typeof id==="string" && boards.get(id)?.purpose==="weather-view";
}
export function publishBrowserView(id:unknown,token:unknown,input:unknown) {
  authorizeBrowserView(id,token);
  const board=get(id,token,"agentToken");
  const idValue=board.state.id, expiresAt=board.state.expiresAt, version=board.state.version+1;
  board.state={id:idValue,expiresAt,version,display:null,browserView:parseBrowserView(input)};
  // Updating the tab is not a read of its browser, history, or profile.
  broadcast(board);
  return {sent:true,version};
}
export function boardPersonalOwner(id: unknown, token: unknown) {
  return profileBoard(id, token).profileId;
}
export function readBoard(id: unknown, token: unknown) {
  return copy(get(id, token, "viewerToken"));
}
/** Only the paired agent that can publish a board may render its existing content. */
export function boardDisplayForRender(id: unknown, token: unknown): BoardDisplay | null {
  return copy(profileBoard(id, token)).display;
}
function broadcast(board: Board) {
  for (const listener of board.listeners) {
    try {
      listener.send(copy(board));
    } catch {
      board.listeners.delete(listener);
    }
  }
  return copy(board);
}
export function publishBoard(id: unknown, token: unknown, input: unknown) {
  const board = profileBoard(id, token),
    display = parseBoardDisplay(input);
  board.state = { id: board.state.id, expiresAt: board.state.expiresAt, display, version: board.state.version + 1 };
  return broadcast(board);
}
/** The caller must first validate and stage this payload; broadcasting never writes a record. */
export function publishBoardDraft(id: unknown, token: unknown, draft: unknown) {
  const board = profileBoard(id, token);
  board.state = {
    id: board.state.id,
    expiresAt: board.state.expiresAt,
    display: null,
    draft: structuredClone(draft),
    version: board.state.version + 1,
  };
  return broadcast(board);
}
/** A paired agent changed Home preferences; the viewer refetches its own profile data. */
export function publishBoardHomeRevision(id: unknown, token: unknown, revision: number) {
  try {
    const board = profileBoard(id, token);
    board.state = { ...board.state, homeRevision: revision };
    broadcast(board);
  } catch (error) {
    if (!(error instanceof BoardError)) throw error;
  }
}
export function subscribeBoard(id: unknown, token: unknown, send: Listener["send"], done?: Listener["done"]) {
  const board = get(id, token, "viewerToken");
  if (board.listeners.size >= 4) throw new BoardError("This board already has four views open.", 429);
  const listener: Listener = { send, ...(done ? { done } : {}) };
  send(copy(board));
  board.listeners.add(listener);
  return () => {
    board.listeners.delete(listener);
  };
}
export function closeBoard(id: unknown, token: unknown) {
  destroy(get(id, token, "viewerToken").state.id);
}

