/** Profile scope follows async work, never shared mutable process state. */
import { AsyncLocalStorage } from "node:async_hooks";

export const primaryProfileId = "self-hosted";
const active = new AsyncLocalStorage<string>();
export function personalOwner(): string {
  return active.getStore() ?? primaryProfileId;
}
export function withPersonalOwner<T>(ownerId: string, work: () => T): T {
  return active.run(ownerId, work);
}
