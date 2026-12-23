import { describe, expect, it, vi, afterEach } from "vitest";
import { withLock, withLocks, hasWebLocks, getLockGuarantee } from "./locks";
import { changeCustomEntry } from "./custom-info";
import { createBackup } from "./backup";
import { blankProfile } from "./model";
import { patchProfileValues, commitApplicationChanges } from "./storage";
import { saveAnswer, recordAnswerUsage } from "./answer-library";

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

  it("reports single-context vs cross-context lock guarantees honestly", () => {
    vi.stubGlobal("navigator", {});
    expect(hasWebLocks()).toBe(false);
    expect(getLockGuarantee()).toBe("single-context");

    vi.stubGlobal("navigator", {
      locks: { request: async <T>(_name: string, cb: () => Promise<T>) => cb() },
    });
    expect(hasWebLocks()).toBe(true);
    expect(getLockGuarantee()).toBe("cross-context");
  });

  it("propagates lock acquisition failures without executing the critical section or leaking earlier locks", async () => {
    const released: string[] = [];
    vi.stubGlobal("navigator", {
      locks: {
        request: async <T>(name: string, cb: () => Promise<T>): Promise<T> => {
          if (name === "second") throw new Error("Lock request aborted");
          try {
            return await cb();
          } finally {
            released.push(name);
          }
        },
      },
    });

    const ran = vi.fn(async () => "mutated");
    await expect(withLocks(["first", "second"], ran)).rejects.toThrow("Lock request aborted");
    expect(ran).not.toHaveBeenCalled();
    expect(released).toEqual(["first"]);
  });

  it("merges simultaneous independent profile edits and rejects same-field conflicts", async () => {
    const p1 = { ...blankProfile("One"), id: "p1" };
    const storage: Record<string, unknown> = { profiles: [p1], activeProfileId: "p1", applications: [] };
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (keys: string | string[]) => {
            await new Promise((r) => setTimeout(r, 3));
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.map((k) => [k, storage[k]]));
          },
          set: async (values: Record<string, unknown>) => {
            await new Promise((r) => setTimeout(r, 3));
            Object.assign(storage, values);
          },
        },
      },
    });

    await Promise.all([
      patchProfileValues(p1, { city: "Bengaluru" }),
      patchProfileValues(p1, { email: "asha@example.invalid" }),
    ]);
    const saved = (storage.profiles as Array<typeof p1>)[0];
    expect(saved.values.city).toBe("Bengaluru");
    expect(saved.values.email).toBe("asha@example.invalid");

    // Stale baseline conflict on the same field must reject rather than overwrite.
    await expect(patchProfileValues(p1, { city: "Mumbai" })).rejects.toThrow("changed in another window");
    expect((storage.profiles as Array<typeof p1>)[0].values.city).toBe("Bengaluru");
  });

  it("merges simultaneous application updates and rejects conflicting edits to the same record", async () => {
    const baseApp = {
      id: "app-1",
      company: "Acme",
      position: "Engineer",
      url: "https://example.invalid/1",
      appliedDate: "2026-01-01",
      status: "Applied",
      resume: "",
      notes: "",
    };
    const storage: Record<string, unknown> = { profiles: [], activeProfileId: "", applications: [baseApp] };
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (keys: string | string[]) => {
            await new Promise((r) => setTimeout(r, 3));
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.map((k) => [k, storage[k]]));
          },
          set: async (values: Record<string, unknown>) => {
            await new Promise((r) => setTimeout(r, 3));
            Object.assign(storage, values);
          },
        },
      },
    });

    await Promise.all([
      commitApplicationChanges([baseApp], [{ ...baseApp, status: "Interview" }]),
      commitApplicationChanges([baseApp], [{ ...baseApp, notes: "Prep systems design" }]),
    ]);
    const saved = (storage.applications as Array<typeof baseApp>)[0];
    expect(saved.status).toBe("Interview");
    expect(saved.notes).toBe("Prep systems design");

    await expect(
      commitApplicationChanges([baseApp], [{ ...baseApp, status: "Offer" }]),
    ).rejects.toThrow("changed in another window");
    expect((storage.applications as Array<typeof baseApp>)[0].status).toBe("Interview");
  });

  it("serializes concurrent Answer Library usage increments and rejects duplicate questions", async () => {
    const storage: Record<string, unknown> = { "easyapply.answer-library": [] };
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (keys: string | string[]) => {
            await new Promise((r) => setTimeout(r, 3));
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.map((k) => [k, storage[k]]));
          },
          set: async (values: Record<string, unknown>) => {
            await new Promise((r) => setTimeout(r, 3));
            Object.assign(storage, values);
          },
        },
      },
    });

    const created = await saveAnswer({
      question: "Why do you enjoy building developer tools?",
      answer: "They multiply team productivity.",
      category: "general",
      tags: [],
      roleTypes: [],
      favorite: false,
    });
    await expect(
      saveAnswer({
        question: "why do you enjoy building developer tools",
        answer: "Duplicate answer",
        category: "general",
        tags: [],
        roleTypes: [],
        favorite: false,
      }),
    ).rejects.toThrow("already exists");

    await Promise.all([recordAnswerUsage(created.id), recordAnswerUsage(created.id)]);
    const saved = (storage["easyapply.answer-library"] as Array<{ usageCount: number; successfulUseCount: number }>)[0];
    expect(saved.usageCount).toBe(2);
    expect(saved.successfulUseCount).toBe(2);
  });

  it("serializes independent custom entry saves for the same profile", async () => {
    const profile = { ...blankProfile("One"), id: "p1" };
    const storage: Record<string, unknown> = { profiles: [profile], "custom:p1": [] };
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (keys: string | string[]) => {
            await new Promise((r) => setTimeout(r, 3));
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.map((k) => [k, storage[k]]));
          },
          set: async (values: Record<string, unknown>) => {
            await new Promise((r) => setTimeout(r, 3));
            Object.assign(storage, values);
          },
        },
      },
    });

    const e1 = { id: "11111111-1111-4111-8111-111111111111", title: "Portfolio note", value: "https://a.example.invalid" };
    const e2 = { id: "22222222-2222-4222-8222-222222222222", title: "Writing sample", value: "https://b.example.invalid" };
    await Promise.all([changeCustomEntry("p1", { save: e1 }), changeCustomEntry("p1", { save: e2 })]);
    const saved = storage["custom:p1"] as Array<{ title: string }>;
    expect(saved.map((e) => e.title).sort()).toEqual(["Portfolio note", "Writing sample"]);
  });
});
