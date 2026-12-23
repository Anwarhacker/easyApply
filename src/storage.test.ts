import { it, expect, vi, describe, afterEach } from "vitest";
import {
  seal,
  unlock,
  readData,
  restrictStorage,
  deleteProfileRecoverable,
  readPendingProfileCleanups,
  retryPendingProfileCleanups,
  patchProfileValues,
  PENDING_PROFILE_CLEANUPS_KEY,
} from "./storage";
import { blankProfile } from "./model";

const resumeMock = vi.hoisted(() => ({
  deleted: [] as string[],
  failDeleteIds: new Set<string>(),
}));
vi.mock("./resume-vault", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./resume-vault")>();
  return {
    ...actual,
    deleteStoredResumeDirect: async (id: string) => {
      if (resumeMock.failDeleteIds.has(id)) throw new Error("Simulated IndexedDB resume delete failure");
      resumeMock.deleted.push(id);
    },
  };
});

afterEach(() => {
  resumeMock.deleted.length = 0;
  resumeMock.failDeleteIds.clear();
  vi.unstubAllGlobals();
});
it("encrypts identity separately and rejects the wrong passphrase", async () => {
  const store: Record<string, unknown> = {};
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        set: async (v: Record<string, unknown>) => Object.assign(store, v),
        get: async (k: string) => ({ [k]: store[k] }),
      },
    },
  });
  const identity = { pan: "ABCDE1234F", aadhaar: "123456789012" };
  await seal("profile", "a separate vault phrase", identity);
  expect(JSON.stringify(store)).not.toContain(identity.pan);
  expect(JSON.stringify(store)).not.toContain(identity.aadhaar);
  expect(await unlock("profile", "a separate vault phrase")).toEqual(identity);
  store["vault:other"] = store["vault:profile"];
  await expect(unlock("other", "a separate vault phrase")).rejects.toThrow(
    "Unable to unlock",
  );
  const record = store["vault:profile"] as { data: number[] };
  record.data[0] ^= 1;
  await expect(unlock("profile", "a separate vault phrase")).rejects.toThrow(
    "Unable to unlock",
  );
  await expect(unlock("profile", "wrong phrase")).rejects.toThrow(
    "Unable to unlock",
  );
  await expect(seal("profile", "short", identity)).rejects.toThrow(
    "12 characters",
  );
  vi.unstubAllGlobals();
});
it("rejects corrupted saved data without overwriting it", async () => {
  const set = vi.fn();
  vi.stubGlobal("chrome", {
    storage: {
      local: { get: async () => ({ profiles: [{ id: "broken" }] }), set },
    },
  });
  await expect(readData()).rejects.toThrow("not been changed");
  expect(set).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
it("restricts storage access to extension contexts", async () => {
  const setAccessLevel = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("chrome", { storage: { local: { setAccessLevel } } });
  await restrictStorage();
  expect(setAccessLevel).toHaveBeenCalledWith({
    accessLevel: "TRUSTED_CONTEXTS",
  });
  vi.unstubAllGlobals();
});
it("keeps previously saved legacy vaults readable", async () => {
  const pass = "legacy vault test phrase",
    salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pass),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const identity = { pan: "ABCDE1234F", aadhaar: "" };
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(identity)),
  );
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async () => ({
          "vault:legacy": {
            salt: [...salt],
            iv: [...iv],
            data: [...new Uint8Array(encrypted)],
          },
        }),
      },
    },
  });
  expect(await unlock("legacy", pass)).toEqual(identity);
  vi.unstubAllGlobals();
});

describe("recoverable profile deletion", () => {
  function makeStorage(initial: Record<string, unknown>, hooks?: {
    onSet?: (values: Record<string, unknown>) => void;
    onRemove?: (keys: string[]) => void;
  }) {
    const store: Record<string, unknown> = { ...initial };
    const chromeMock = {
      storage: {
        local: {
          get: async (keys: unknown) => {
            if (keys === null) return { ...store };
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.filter(k => typeof k === "string").map(k => [String(k), store[String(k)]]));
          },
          set: async (values: Record<string, unknown>) => {
            hooks?.onSet?.(values);
            Object.assign(store, values);
          },
          remove: async (keys: string | string[]) => {
            const list = Array.isArray(keys) ? keys : [keys];
            hooks?.onRemove?.(list);
            for (const key of list) delete store[key];
          },
        },
      },
    };
    vi.stubGlobal("chrome", chromeMock);
    return store;
  }

  it("removes only the target profile's owned data and leaves other profiles intact", async () => {
    const p1 = { ...blankProfile("One"), id: "p1" };
    const p2 = { ...blankProfile("Two"), id: "p2" };
    const store = makeStorage({
      profiles: [p1, p2],
      activeProfileId: "p1",
      applications: [],
      "vault:p1": { v: 1 },
      "custom:p1": [],
      "easyapply.learning:p1": true,
      "easyapply.learned-autofill:p1": true,
      "vault:p2": { v: 2 },
      "custom:p2": [{ id: "keep" }],
      "easyapply.learning:p2": true,
      "easyapply.learned-autofill:p2": false,
    });

    const res = await deleteProfileRecoverable("p1");
    expect(res.pendingCleanup).toBe(false);
    expect(res.failedSteps).toEqual([]);
    expect(res.profiles.map(p => p.id)).toEqual(["p2"]);
    expect(res.activeProfileId).toBe("");
    expect(resumeMock.deleted).toEqual(["p1"]);
    expect(store["vault:p1"]).toBeUndefined();
    expect(store["custom:p1"]).toBeUndefined();
    expect(store["easyapply.learning:p1"]).toBeUndefined();
    expect(store["easyapply.learned-autofill:p1"]).toBeUndefined();
    expect(store[PENDING_PROFILE_CLEANUPS_KEY]).toBeUndefined();
    // Unrelated profile p2 is completely untouched.
    expect(store["vault:p2"]).toEqual({ v: 2 });
    expect(store["custom:p2"]).toEqual([{ id: "keep" }]);
    expect(store["easyapply.learning:p2"]).toBe(true);
    expect(store["easyapply.learned-autofill:p2"]).toBe(false);
  });

  it("rolls back the pending-cleanup marker and keeps the profile intact if saveProfiles fails", async () => {
    const p1 = { ...blankProfile("One"), id: "p1" };
    const store = makeStorage(
      { profiles: [p1], activeProfileId: "p1", applications: [], "vault:p1": { keep: true } },
      {
        onSet: (values) => {
          if ("profiles" in values) throw new Error("Simulated profiles write failure");
        },
      },
    );

    await expect(deleteProfileRecoverable("p1")).rejects.toThrow("Simulated profiles write failure");
    expect(store.profiles).toEqual([p1]);
    expect(store["vault:p1"]).toEqual({ keep: true });
    expect(store[PENDING_PROFILE_CLEANUPS_KEY]).toBeUndefined();
    expect(resumeMock.deleted).toEqual([]);
  });

  it("records incomplete resume cleanup and finishes it on retry", async () => {
    const p1 = { ...blankProfile("One"), id: "p1" };
    const store = makeStorage({
      profiles: [p1],
      activeProfileId: "p1",
      applications: [],
      "vault:p1": { old: true },
      "custom:p1": [],
    });
    resumeMock.failDeleteIds.add("p1");

    const res = await deleteProfileRecoverable("p1");
    expect(res.pendingCleanup).toBe(true);
    expect(res.failedSteps).toEqual(["resume"]);
    expect(store["vault:p1"]).toBeUndefined();
    expect(await readPendingProfileCleanups()).toEqual([
      expect.objectContaining({ profileId: "p1", failedSteps: ["resume"] }),
    ]);

    resumeMock.failDeleteIds.clear();
    const retry = await retryPendingProfileCleanups();
    expect(retry.completed).toEqual(["p1"]);
    expect(retry.remaining).toEqual([]);
    expect(resumeMock.deleted).toEqual(["p1"]);
    expect(store[PENDING_PROFILE_CLEANUPS_KEY]).toBeUndefined();
  });

  it("records incomplete Chrome storage cleanup and finishes it on retry", async () => {
    const p1 = { ...blankProfile("One"), id: "p1" };
    let failProfileRemove = true;
    const store = makeStorage(
      {
        profiles: [p1],
        activeProfileId: "p1",
        applications: [],
        "vault:p1": { secret: true },
        "custom:p1": [{ id: "c1" }],
        "easyapply.learning:p1": true,
        "easyapply.learned-autofill:p1": true,
      },
      {
        onRemove: (keys) => {
          if (failProfileRemove && keys.includes("vault:p1")) {
            throw new Error("Simulated storage remove failure");
          }
        },
      },
    );

    const res = await deleteProfileRecoverable("p1");
    expect(res.pendingCleanup).toBe(true);
    expect(res.failedSteps).toEqual(["storage"]);
    expect(store["vault:p1"]).toEqual({ secret: true });
    expect(resumeMock.deleted).toEqual(["p1"]);

    failProfileRemove = false;
    const retry = await retryPendingProfileCleanups("p1");
    expect(retry.completed).toEqual(["p1"]);
    expect(retry.remaining).toEqual([]);
    expect(store["vault:p1"]).toBeUndefined();
    expect(store["custom:p1"]).toBeUndefined();
    expect(store["easyapply.learning:p1"]).toBeUndefined();
    expect(store["easyapply.learned-autofill:p1"]).toBeUndefined();
  });

  it("recovers orphaned pending cleanup left behind after a browser/service-worker interruption", async () => {
    const store = makeStorage({
      profiles: [],
      activeProfileId: "",
      applications: [],
      "vault:interrupted": { orphaned: true },
      "custom:interrupted": [],
      [PENDING_PROFILE_CLEANUPS_KEY]: [
        { profileId: "interrupted", requestedAt: 1700000000000, failedSteps: ["storage", "resume"] },
      ],
    });

    const retry = await retryPendingProfileCleanups();
    expect(retry.completed).toEqual(["interrupted"]);
    expect(retry.remaining).toEqual([]);
    expect(store["vault:interrupted"]).toBeUndefined();
    expect(store["custom:interrupted"]).toBeUndefined();
    expect(resumeMock.deleted).toEqual(["interrupted"]);
  });

  it("never deletes data belonging to a profile recreated with the same ID", async () => {
    const recreated = { ...blankProfile("Recreated"), id: "same-id" };
    const store = makeStorage({
      profiles: [recreated],
      activeProfileId: "same-id",
      applications: [],
      "vault:same-id": { newSecret: true },
      "custom:same-id": [{ id: "new-entry" }],
      [PENDING_PROFILE_CLEANUPS_KEY]: [
        { profileId: "same-id", requestedAt: 1700000000000, failedSteps: ["storage", "resume"] },
      ],
    });

    const retry = await retryPendingProfileCleanups();
    expect(retry.completed).toEqual([]);
    expect(retry.skippedRecreated).toEqual(["same-id"]);
    expect(retry.remaining).toEqual([]);
    expect(store["vault:same-id"]).toEqual({ newSecret: true });
    expect(store["custom:same-id"]).toEqual([{ id: "new-entry" }]);
    expect(resumeMock.deleted).toEqual([]);
  });

  it("rejects stale patchProfileValues after deletion so deleted profiles cannot be recreated", async () => {
    const p1 = { ...blankProfile("One"), id: "p1" };
    const store = makeStorage({ profiles: [p1], activeProfileId: "p1", applications: [] });

    await deleteProfileRecoverable("p1");
    await expect(patchProfileValues(p1, { email: "stale@example.invalid" })).rejects.toThrow("deleted");
    expect(store.profiles).toEqual([]);
  });

  it("rejects corrupted pending cleanup records without overwriting them", async () => {
    const set = vi.fn();
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async () => ({ [PENDING_PROFILE_CLEANUPS_KEY]: [{ profileId: "", failedSteps: ["invalid"] }] }),
          set,
        },
      },
    });

    await expect(readPendingProfileCleanups()).rejects.toThrow("not been changed");
    expect(set).not.toHaveBeenCalled();
  });
});
