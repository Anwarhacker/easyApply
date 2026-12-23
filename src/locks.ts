/**
 * Canonical lock acquisition order to prevent deadlocks across extension contexts:
 *   1. easyapply-backup-import
 *   2. easyapply-field-memory
 *   3. easyapply-applications
 *   4. easyapply-answer-library
 *   5. easyApply-custom:<profileId> (sorted ascending)
 *   6. easyapply-vault:<profileId> (sorted ascending)
 *   7. easyapply-resumes
 *
 * Standalone locks (never combined with the ordered group above):
 *   - account-credentials:v1
 *   - saved-accounts:v2
 *   - easyapply-ai-key
 */

// In-process FIFO queue fallback when Web Locks API is unavailable (e.g. non-browser
// tests or restricted contexts). This does NOT coordinate separate extension contexts
// (service worker, popup, or settings tabs); cross-context mutual exclusion requires
// navigator.locks.
const fallbackQueues = new Map<string, Promise<void>>();

/** Return true when the browser Web Locks API is available for cross-context locking. */
export function hasWebLocks(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.locks?.request === "function";
}

/** Report the mutual-exclusion guarantee available in the current runtime. */
export function getLockGuarantee(): "cross-context" | "single-context" {
  return hasWebLocks() ? "cross-context" : "single-context";
}

function runInFallbackQueue<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const previous = fallbackQueues.get(name) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  fallbackQueues.set(name, tail);
  return previous.then(fn).finally(() => {
    release();
    if (fallbackQueues.get(name) === tail) {
      fallbackQueues.delete(name);
    }
  });
}

/** Acquire a Web Lock when available, or fall back to an in-process FIFO mutex. */
export function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (hasWebLocks()) {
    return navigator.locks.request(name, fn);
  }
  return runInFallbackQueue(name, fn);
}

/** Acquire multiple distinct locks strictly in caller-supplied order. */
export async function withLocks<T>(names: string[], fn: () => Promise<T>): Promise<T> {
  const ordered = [...new Set(names)];
  async function acquire(index: number): Promise<T> {
    if (index >= ordered.length) return fn();
    return withLock(ordered[index], () => acquire(index + 1));
  }
  return acquire(0);
}
