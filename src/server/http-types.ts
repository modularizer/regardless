/** Structural request and response types shared by the route modules. */
import type { IncomingMessage } from "node:http";

export type LogResponse = { status(code: number): { json(value: unknown): void }; json(value: unknown): void };
export type LocalWriteRequest = {
  body: unknown;
  headers: { host?: string; origin?: string; "x-regardless-local"?: string; "content-type"?: string };
};
export type LocalAdminRequest = IncomingMessage & { body?: unknown };
export type LocalAdminResponse = LogResponse & { setHeader(name: string, value: string): void };
export type McpResponse = {
  status(code: number): { json(value: unknown): void; end(): void };
  setHeader(name: string, value: string): void;
};
export type VisualResponse = LogResponse & { setHeader(name: string, value: string): void; end(data: Buffer): void };
export type PhotoRequest = IncomingMessage & LocalWriteRequest & { query: unknown };
export type ArtResponse = LogResponse & { setHeader(name: string, value: string): void; end(data: string): void };

/** Each route declares only the request and response members it uses, so handler parameters are contravariant. */
type Handler = (req: never, res: never, next: () => void) => unknown;
export interface HttpApp {
  disable(setting: string): unknown;
  use(handler: Handler): unknown;
  use(paths: string[], handler: Handler): unknown;
  get(path: string | RegExp, handler: Handler): unknown;
  post(path: string, handler: Handler): unknown;
  options(path: string, handler: Handler): unknown;
  delete(path: string, handler: Handler): unknown;
}
