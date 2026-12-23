import { describe, expect, it, vi, afterEach } from "vitest";
import { withLock, withLocks } from "./locks";
import { changeCustomEntry } from "./custom-info";
import { createBackup } from "./backup";
import { blankProfile } from "./model";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lock fallback and canonical ordering", () => {
  it("serializes concurrent operations in FIFO order when navigator.locks is unavailable", async () => {
    vi.stubGlobal("navigator", {});
    const events: string[] = [];
    let active = 0;
    let maxActive = 0;

    const runTask = (name: string, delayMs: number) =>
      withLock("shared-resource", async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        events.push(`start:${name}`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        events.push(`end:${name}`);
        active--;
        return name;
      });

    const results = await Promise.all([
      runTask("first", 15),
      runTask("second", 5),
      runTask("third", 1),
    ]);

    expect(results).toEqual(["first", "second", "third"]);
    expect(maxActive).toBe(1);
    expect(events).toEqual([
      "start:first",
      "end:first",
      "start:second",
      "end:second",
      "start:third",
      "end:third",
    ]);
  });

  it("releases the fallback queue cleanly even when a task throws", async () => {
    vi.stubGlobal("navigator", {});
    const failing = withLock("fault-queue", async () => {
      throw new Error("boom");
    });
    const succeeding = withLock("fault-queue", async () => "recovered");

    await expect(failing).rejects.toThrow("boom");
    await expect(succeeding).resolves.toBe("recovered");
  });

  it("deduplicates names and preserves caller order in withLocks", async () => {
    const acquired: string[] = [];
    vi.stubGlobal("navigator", {
      locks: {
        request: async <T>(name: string, cb: () => Promise<T>): Promise<T> => {
          acquired.push(name);
          return cb();
        },
      },
    });

    await withLocks(["a", "b", "a", "c", "b"], async () => "ok");
    expect(acquired).toEqual(["a", "b", "c"]);
  });

  it("acquires easyapply-field-memory before easyApply-custom:<id> in changeCustomEntry", async () => {
    const acquired: string[] = [];
    vi.stubGlobal("navigator", {
      locks: {
        request: async <T>(name: string, cb: () => Promise<T>): Promise<T> => {
          acquired.push(name);
          return cb();
        },
      },
    });
    const profile = { ...blankProfile("One"), id: "p1" };
    const storage: Record<string, unknown> = { profiles: [profile], "custom:p1": [] };
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (keys: string | string[]) => {
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.map((k) => [k, storage[k]]));
          },
          set: async (values: Record<string, unknown>) => {
            Object.assign(storage, values);
          },
        },
      },
    });

    const entry = {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Portfolio note",
      value: "https://example.invalid",
    };
    await changeCustomEntry("p1", { save: entry });
    expect(acquired).toEqual(["easyapply-field-memory", "easyApply-custom:p1"]);
    expect(storage["custom:p1"]).toEqual([entry]);
  });

  it("acquires canonical locks during createBackup to avoid torn exports", async () => {
    const acquired: string[] = [];
    vi.stubGlobal("navigator", {
      locks: {
        request: async <T>(name: string, cb: () => Promise<T>): Promise<T> => {
          acquired.push(name);
          return cb();
        },
      },
    });
    const p2 = { ...blankProfile("Two"), id: "p2" };
    const p1 = { ...blankProfile("One"), id: "p1" };
    const storage: Record<string, unknown> = {
      profiles: [p2, p1],
      applications: [],
      activeProfileId: "p1",
      "easyapply.answer-library": [],
      "custom:p1": [],
      "custom:p2": [],
    };
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (keys: string | string[]) => {
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.map((k) => [k, storage[k]]));
          },
        },
      },
    });

    await createBackup(["profiles", "applications", "answerLibrary", "customEntries"]);
    expect(acquired).toEqual([
      "easyapply-field-memory",
      "easyapply-applications",
      "easyapply-answer-library",
      "easyApply-custom:p1",
      "easyApply-custom:p2",
    ]);
  });
});
