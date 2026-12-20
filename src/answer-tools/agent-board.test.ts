import { expect, it, vi } from "vitest";
import {
  closeBoard,
  createBoard,
  getBoardTheme,
  updateBoardTheme,
  parseBoardDisplay,
  publishBoard,
  readBoard,
  subscribeBoard,
} from "./agent-board.js";
const valid = {
  title: "Local weather",
  blocks: [
    { type: "metrics", heading: "First", items: [{ label: "Water level", value: 0, unit: "m" }] },
    {
      type: "series",
      heading: "Temperature",
      points: [
        { label: "Yesterday", value: -4 },
        { label: "Today", value: 1 },
      ],
    },
  ],
};
it("separates publish and viewer credentials and never returns credentials in a snapshot", () => {
  const board = createBoard();
  try {
    expect(board.agentToken).not.toBe(board.viewerToken);
    expect(() => readBoard(board.id, board.agentToken)).toThrow("not found");
    expect(() => publishBoard(board.id, board.viewerToken, valid)).toThrow("not found");
    expect(() => closeBoard(board.id, board.agentToken)).toThrow("not found");
    const snap = publishBoard(board.id, board.agentToken, valid);
    expect(snap).toEqual({ id: board.id, expiresAt: board.expiresAt, version: 1, display: valid });
    snap.display?.blocks.pop();
    expect(readBoard(board.id, board.viewerToken).display).toEqual(valid);
  } finally {
    closeBoard(board.id, board.viewerToken);
  }
});
it("pushes initial state then replacements; invalid writes don't advance version", () => {
  const b = createBoard(),
    send = vi.fn(),
    done = vi.fn();
  subscribeBoard(b.id, b.viewerToken, send, done);
  try {
    expect(() => publishBoard(b.id, b.agentToken, { ...valid, style: {} })).toThrow("Unknown");
    expect(readBoard(b.id, b.viewerToken).version).toBe(0);
    publishBoard(b.id, b.agentToken, valid);
    publishBoard(b.id, b.agentToken, { ...valid, title: "Next" });
    expect(send.mock.calls.map(([snapshot]) => snapshot.version)).toEqual([0, 1, 2]);
    expect(send.mock.lastCall?.[0].display.title).toBe("Next");
  } finally {
    closeBoard(b.id, b.viewerToken);
  }
  expect(done).toHaveBeenCalledOnce();
});
it("expires subscribed views and bounds history-free displays", () => {
  vi.useFakeTimers();
  try {
    const b = createBoard(),
      done = vi.fn();
    subscribeBoard(b.id, b.viewerToken, vi.fn(), done);
    vi.advanceTimersByTime(15 * 60_000);
    expect(done).toHaveBeenCalledOnce();
    expect(() => readBoard(b.id, b.viewerToken)).toThrow("expired");
  } finally {
    vi.useRealTimers();
  }
  expect(() => parseBoardDisplay({ title: "x", blocks: [{ type: "html", heading: "not supported" }] })).toThrow();
  expect(() => parseBoardDisplay({ ...valid, blocks: Array(7).fill(valid.blocks[0]) })).toThrow("exceeds");
  expect(() =>
    parseBoardDisplay({ title: "x", blocks: [{ type: "series", heading: "x", points: [{ label: "a", value: Infinity }] }] }),
  ).toThrow("range");
});

it("keeps appearance defaults separate per board and viewer-authorized", () => {
  const first = createBoard("ember"),
    second = createBoard("glacier");
  try {
    expect(getBoardTheme(first.id, first.agentToken)).toBe("ember");
    expect(getBoardTheme(first.id, second.agentToken)).toBeUndefined();
    expect(() => updateBoardTheme(first.id, first.agentToken, "water")).toThrow("not found");
    updateBoardTheme(first.id, first.viewerToken, { preset: "water", accent: "#beefca" });
    expect(getBoardTheme(first.id, first.agentToken)).toEqual({ preset: "water", accent: "#beefca" });
    expect(getBoardTheme(second.id, second.agentToken)).toBe("glacier");
    expect(readBoard(first.id, first.viewerToken).version).toBe(0);
  } finally {
    closeBoard(first.id, first.viewerToken);
    closeBoard(second.id, second.viewerToken);
  }
});
