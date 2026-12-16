/** Acquire a Web Lock when available in browser/service-worker contexts. */
export function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && typeof navigator.locks?.request === "function") {
    return navigator.locks.request(name, fn);
  }
  return fn();
}

/** Acquire multiple distinct Web Locks strictly in caller-supplied order. */
export async function withLocks<T>(names: string[], fn: () => Promise<T>): Promise<T> {
  const ordered = [...new Set(names)];
  async function acquire(index: number): Promise<T> {
    if (index >= ordered.length) return fn();
    return withLock(ordered[index], () => acquire(index + 1));
  }
  return acquire(0);
}
