export function safeIndex(value: unknown): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("Invalid array index");
  return n;
}

/** Keep large chain integers JSON-safe, including persisted search results. */
export function chainUint(value: string | bigint | number): number | string {
  if (typeof value === "number") return safeIndex(value);
  const n = BigInt(value);
  return n > BigInt(Number.MAX_SAFE_INTEGER) ? n.toString() : safeIndex(n);
}

export function adjustCount(value: number | string, delta: number) {
  const next = BigInt(value) + BigInt(delta);
  return next > 0n ? chainUint(next) : 0;
}
