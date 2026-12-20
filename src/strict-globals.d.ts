/** Parsed and narrowed external data is `unknown` until validated; the standard library types say `any`. */
interface ArrayConstructor {
  isArray(value: unknown): value is unknown[];
}
interface JSON {
  parse(text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown): unknown;
}
