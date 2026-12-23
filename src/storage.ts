import type { Profile, Application, Sensitive } from "./model";
import { profileSchema } from "./model";
import { applicationSchema, sensitiveSchema } from "./security";
import { z } from "zod";
import { migrateProfile } from "./fresher";
import { mergeProfileEdits } from "./profile-edits";
import { mergeApplicationChanges, sameApplication } from "./application-tracker";
import { withLock, withLocks } from "./locks";
import { deleteStoredResumeDirect } from "./resume-vault";
const profilesSchema = z.array(profileSchema).max(100).refine(profiles => new Set(profiles.map(p => p.id)).size === profiles.length, "Profile IDs must be unique");
export async function restrictStorage() {
  await chrome.storage.local.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS",
  });
}
export async function readData(): Promise<{
  profiles: Profile[];
  applications: Application[];
  activeProfileId: string;
}> {
  const d = await chrome.storage.local.get(["profiles", "applications", "activeProfileId"]);
  const profiles = profilesSchema
    .safeParse(
      Array.isArray(d.profiles)
        ? d.profiles.map(migrateProfile)
        : (d.profiles ?? []),
    );
  const applications = z
    .array(applicationSchema)
    .max(5000)
    .safeParse(d.applications ?? []);
  if (!profiles.success || !applications.success) {
    const diagnostics = [
      !profiles.success ? `profiles (${profiles.error.issues.slice(0, 3).map(issue => issue.path.join(".") || issue.message).join(", ")})` : "",
      !applications.success ? `applications (${applications.error.issues.slice(0, 3).map(issue => issue.path.join(".") || issue.message).join(", ")})` : "",
    ].filter(Boolean).join("; ");
    throw Error(
      `Saved data could not be validated${diagnostics ? `: ${diagnostics}` : ""}. It has not been changed. Reload easyApply; if this persists, keep the stored data for recovery.`,
    );
  }
  return {
    profiles: profiles.data,
    applications: applications.data,
    // Only legacy stores without a preference default to the first profile.
    activeProfileId: d.activeProfileId === undefined
      ? (profiles.data[0]?.id ?? "")
      : (profiles.data.find((p) => p.id === d.activeProfileId)?.id ?? ""),
  };
}
/** Low-level writer. Callers must hold the `easyapply-field-memory` lock. */
export async function saveProfiles(profiles: Profile[], activeProfileId?: string) {
  if (activeProfileId && !profiles.some((p) => p.id === activeProfileId))
    throw Error("Select a saved profile.");
  await chrome.storage.local.set({
    profiles: profilesSchema.parse(profiles),
    ...(activeProfileId !== undefined ? { activeProfileId } : {}),
  });
}
export async function patchProfileValues(baseline: Profile, values: Partial<Profile["values"]>) {
  return withLock("easyapply-field-memory", async () => {
    const data = await readData();
    const current = data.profiles.find(p => p.id === baseline.id);
    if (!current) throw Error("This profile was deleted. Create or select a saved profile.");
    const nextProfile = mergeProfileEdits(current, baseline, { ...baseline, values: { ...baseline.values, ...values } });
    const profiles = data.profiles.map(p => p.id === baseline.id ? nextProfile : p);
    await saveProfiles(profiles);
    return profiles;
  });
}
export async function saveActiveProfile(id: string) {
  return withLock("easyapply-field-memory", async () => {
    const { profiles } = await readData();
    if (id && !profiles.some((p) => p.id === id))
      throw Error("This profile is no longer available. Choose a saved profile.");
    await chrome.storage.local.set({ activeProfileId: id });
  });
}
/** Low-level writer. Callers must hold the `easyapply-applications` lock. */
export async function saveApplications(applications: Application[]) {
  await chrome.storage.local.set({
    applications: z.array(applicationSchema).max(5000).parse(applications),
  });
}
export async function commitApplicationChanges(baseline: Application[], desired: Application[]) {
  return withLock("easyapply-applications", async () => {
    const { applications } = await readData();
    const merged = mergeApplicationChanges(applications, baseline, desired);
    await saveApplications(merged);
    return merged;
  });
}
export async function recordApplication(value: unknown) {
  const app = applicationSchema.parse(value);
  return withLock("easyapply-applications", async () => {
    const { applications } = await readData();
    const duplicate = applications.some(saved => sameApplication(saved, app));
    if (!duplicate && applications.some(saved => saved.id === app.id)) throw Error("An application with this ID already exists.");
    if (!duplicate) await saveApplications([app, ...applications]);
    return { success: true, duplicate };
  });
}

export const PENDING_PROFILE_CLEANUPS_KEY = "easyapply.pending-profile-cleanups";
export const pendingProfileCleanupSchema = z.object({
  profileId: z.string().min(1).max(100),
  requestedAt: z.number().int().positive(),
  failedSteps: z.array(z.enum(["storage", "resume"])).min(1).max(2),
});
export type PendingProfileCleanup = z.infer<typeof pendingProfileCleanupSchema>;
const pendingCleanupsListSchema = z.array(pendingProfileCleanupSchema).max(100);

function profileScopedStorageKeys(profileId: string): string[] {
  return [
    "vault:" + profileId,
    "custom:" + profileId,
    "easyapply.learning:" + profileId,
    "easyapply.learned-autofill:" + profileId,
  ];
}

export async function readPendingProfileCleanups(): Promise<PendingProfileCleanup[]> {
  const raw = (await chrome.storage.local.get(PENDING_PROFILE_CLEANUPS_KEY))[PENDING_PROFILE_CLEANUPS_KEY];
  const parsed = pendingCleanupsListSchema.safeParse(raw ?? []);
  if (!parsed.success) {
    throw Error("Pending profile cleanup records could not be validated. Existing data has not been changed.");
  }
  return parsed.data;
}

async function writePendingProfileCleanups(items: PendingProfileCleanup[]): Promise<void> {
  const validated = pendingCleanupsListSchema.parse(items);
  if (validated.length === 0) {
    await chrome.storage.local.remove(PENDING_PROFILE_CLEANUPS_KEY);
    return;
  }
  await chrome.storage.local.set({ [PENDING_PROFILE_CLEANUPS_KEY]: validated });
}

/**
 * Delete a profile with a durable pending-cleanup queue so interrupted or
 * partially failed vault/custom/learning/resume cleanup can be safely retried.
 */
export async function deleteProfileRecoverable(profileId: string): Promise<{
  profiles: Profile[];
  activeProfileId: string;
  pendingCleanup: boolean;
  failedSteps: Array<"storage" | "resume">;
}> {
  if (!profileId) throw Error("Select a saved profile to delete.");
  return withLocks([
    "easyapply-field-memory",
    `easyApply-custom:${profileId}`,
    `easyapply-vault:${profileId}`,
    "easyapply-resumes",
  ], async () => {
    const current = await readData();
    if (!current.profiles.some(p => p.id === profileId)) {
      throw Error("This profile was already deleted in another window.");
    }
    const existingPending = await readPendingProfileCleanups();
    const withoutTarget = existingPending.filter(item => item.profileId !== profileId);
    const pendingEntry: PendingProfileCleanup = {
      profileId,
      requestedAt: Date.now(),
      failedSteps: ["storage", "resume"],
    };
    // Record recoverable state before removing the profile record.
    await writePendingProfileCleanups([...withoutTarget, pendingEntry]);

    const nextProfiles = current.profiles.filter(p => p.id !== profileId);
    const nextActiveId = current.activeProfileId === profileId ? "" : current.activeProfileId;
    try {
      await saveProfiles(nextProfiles, nextActiveId);
    } catch (error) {
      try {
        await writePendingProfileCleanups(withoutTarget);
      } catch {
        /* Keep existing error primary; pending queue remains recoverable if written. */
      }
      throw error;
    }

    const failedSteps: Array<"storage" | "resume"> = [];
    try {
      await chrome.storage.local.remove(profileScopedStorageKeys(profileId));
    } catch {
      failedSteps.push("storage");
    }
    try {
      await deleteStoredResumeDirect(profileId);
    } catch {
      failedSteps.push("resume");
    }

    try {
      await writePendingProfileCleanups(
        failedSteps.length
          ? [...withoutTarget, { ...pendingEntry, failedSteps }]
          : withoutTarget,
      );
    } catch {
      /* Cleanup already attempted; return accurate status so the caller does not claim full cleanup. */
      return {
        profiles: nextProfiles,
        activeProfileId: nextActiveId,
        pendingCleanup: true,
        failedSteps: failedSteps.length ? failedSteps : ["storage"],
      };
    }

    return {
      profiles: nextProfiles,
      activeProfileId: nextActiveId,
      pendingCleanup: failedSteps.length > 0,
      failedSteps,
    };
  });
}

/**
 * Retry incomplete profile-scoped cleanup records under canonical locks.
 * Never deletes data if a profile with the same ID currently exists.
 */
export async function retryPendingProfileCleanups(targetProfileId?: string): Promise<{
  completed: string[];
  remaining: PendingProfileCleanup[];
  skippedRecreated: string[];
}> {
  return withLock("easyapply-field-memory", async () => {
    const initial = await readPendingProfileCleanups();
    const candidateIds = [...new Set(
      initial
        .filter(item => !targetProfileId || item.profileId === targetProfileId)
        .map(item => item.profileId),
    )].sort();
    if (!candidateIds.length) {
      return { completed: [], remaining: initial, skippedRecreated: [] };
    }
    const tailLocks = [
      ...candidateIds.map(id => `easyApply-custom:${id}`),
      ...candidateIds.map(id => `easyapply-vault:${id}`),
      "easyapply-resumes",
    ];
    return withLocks(tailLocks, async () => {
      const current = await readData();
      const pending = await readPendingProfileCleanups();
      const liveIds = new Set(current.profiles.map(p => p.id));
      const completed: string[] = [];
      const skippedRecreated: string[] = [];
      const remaining: PendingProfileCleanup[] = [];

      for (const entry of pending) {
        if (targetProfileId && entry.profileId !== targetProfileId) {
          remaining.push(entry);
          continue;
        }
        // Guard against deleting data belonging to a profile recreated with the same ID.
        if (liveIds.has(entry.profileId)) {
          skippedRecreated.push(entry.profileId);
          continue;
        }
        const nextFailed: Array<"storage" | "resume"> = [];
        if (entry.failedSteps.includes("storage")) {
          try {
            await chrome.storage.local.remove(profileScopedStorageKeys(entry.profileId));
          } catch {
            nextFailed.push("storage");
          }
        }
        if (entry.failedSteps.includes("resume")) {
          try {
            await deleteStoredResumeDirect(entry.profileId);
          } catch {
            nextFailed.push("resume");
          }
        }
        if (nextFailed.length) {
          remaining.push({ ...entry, failedSteps: nextFailed });
        } else {
          completed.push(entry.profileId);
        }
      }

      await writePendingProfileCleanups(remaining);
      return { completed, remaining, skippedRecreated };
    });
  });
}
const bytes = z.array(z.number().int().min(0).max(255));
const vaultSchema = z.object({
  version: z.literal(2).optional(),
  salt: bytes.length(16),
  iv: bytes.length(12),
  data: bytes.min(16).max(4096),
});
type Vault = z.infer<typeof vaultSchema>;
async function key(pass: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pass),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function seal(id: string, pass: string, value: Sensitive) {
  value = sensitiveSchema.parse(value);
  if (pass.length < 12)
    throw Error("Use a vault passphrase with at least 12 characters.");
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  // Keep this legacy AAD namespace stable across branding changes.
  const data = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode("ApplyEase:" + id),
    },
    await key(pass, salt),
    new TextEncoder().encode(JSON.stringify(value)),
  );
  await withLock(`easyapply-vault:${id}`, async () => {
    await chrome.storage.local.set({
      ["vault:" + id]: {
        version: 2,
        salt: [...salt],
        iv: [...iv],
        data: [...new Uint8Array(data)],
      } satisfies Vault,
    });
  });
}
export async function unlock(id: string, pass: string): Promise<Sensitive> {
  const k = "vault:" + id;
  const saved = await withLock(`easyapply-vault:${id}`, async () => (await chrome.storage.local.get(k))[k]);
  if (!saved) throw Error("No encrypted identity saved for this profile.");
  try {
    const d = vaultSchema.parse(saved);
    const raw = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: new Uint8Array(d.iv),
        ...(d.version === 2
          ? { additionalData: new TextEncoder().encode("ApplyEase:" + id) }
          : {}),
      },
      await key(pass, new Uint8Array(d.salt)),
      new Uint8Array(d.data),
    );
    return sensitiveSchema.parse(JSON.parse(new TextDecoder().decode(raw)));
  } catch {
    throw Error("Unable to unlock identity. Check your vault passphrase.");
  }
}
