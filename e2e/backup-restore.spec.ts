import { test, expect, chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";

test("exports, clears, and restores supported profile data through the extension UI", async () => {
  const extension = path.resolve(process.env.EASYAPPLY_EXTENSION_PATH || "dist");
  const profileRoot = path.resolve(".test-browser-profiles");
  await mkdir(profileRoot, { recursive: true });
  const profileDir = await mkdtemp(path.join(profileRoot, "backup-"));
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    executablePath: process.env.APPLYEASE_CHROMIUM ?? (existsSync(".browser/chrome.exe") ? path.resolve(".browser/chrome.exe") : undefined),
    headless: true,
    acceptDownloads: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    viewport: { width: 1100, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    context.setDefaultTimeout(15000);
    const manager = await context.newPage();
    await manager.goto("chrome://extensions");
    const card = manager.locator("extensions-item").filter({ hasText: "easyApply" });
    await expect(card).toBeVisible();
    const id = await card.getAttribute("id");
    expect(id).toBeTruthy();
    const page = await context.newPage();
    await page.goto(`chrome-extension://${id}/settings.html`);
    await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
    await page.evaluate(async () => chrome.storage.local.set({ "onboarding:v2": { done: true, step: 0 } }));
    await page.reload();
    await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByRole("button", { name: "Expand all sections", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Expand all sections", exact: true }).click();
    await page.getByLabel("Profile name", { exact: true }).fill("Backup Journey Profile");
    await page.getByLabel("Full Name", { exact: true }).fill("Test Applicant");
    await page.getByLabel("Email", { exact: true }).fill("backup-test@example.invalid");
    await page.getByLabel("University", { exact: true }).fill("Example University");
    await page.getByRole("button", { name: "Save profile", exact: true }).click();
    await expect(page.locator(".profile-saved-toast")).toContainText("Profile saved");
    const profileId = await page.evaluate(async () => (await chrome.storage.local.get("activeProfileId")).activeProfileId as string);
    expect(profileId).toBeTruthy();

    const resume = page.getByLabel("Upload resume document");
    await expect(resume).toBeEnabled();
    await resume.setInputFiles({ name: "backup-resume.txt", mimeType: "text/plain", buffer: Buffer.from("Test resume for backup workflow") });
    await expect(page.getByRole("region", { name: "Resume document" })).toContainText("backup-resume.txt");

    await page.getByRole("button", { name: "Answer Library", exact: true }).click();
    await page.getByLabel("Question", { exact: true }).fill("What makes you a good fit?");
    await page.getByLabel("Answer", { exact: true }).fill("I build reliable products with accessible interfaces.");
    await page.getByRole("button", { name: "Save answer", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Answer saved" })).toBeVisible();

    await page.getByRole("button", { name: "Application Tracker", exact: true }).click();
    await page.getByRole("button", { name: "+ Add application", exact: true }).click();
    await page.getByLabel("Company", { exact: true }).fill("Backup Journey Labs");
    await page.getByLabel("Position", { exact: true }).fill("Software Engineer");
    await page.getByLabel("Notes / next step", { exact: true }).fill("Follow up after export.");
    await page.getByRole("button", { name: "Save application", exact: true }).click();
    await expect(page.locator(".tracker-record")).toContainText("Backup Journey Labs");

    await page.getByRole("button", { name: "Job Profiles", exact: true }).click();
    await page.getByRole("checkbox", { name: "Learn new answers automatically" }).check();
    await expect(page.getByRole("checkbox", { name: "Learn new answers automatically" })).toBeChecked();
    await page.getByRole("checkbox", { name: /Preselect high-confidence verified learned answers/ }).check();
    await expect(page.getByRole("checkbox", { name: /Preselect high-confidence verified learned answers/ })).toBeChecked();
    await page.getByRole("button", { name: "Saved info", exact: true }).click();
    const savedInfo = page.getByRole("dialog", { name: "Saved info" });
    await savedInfo.getByRole("button", { name: "+ Add entry" }).click();
    await savedInfo.getByLabel("Title", { exact: true }).fill("Portfolio note");
    await savedInfo.getByLabel("Value", { exact: true }).fill("https://portfolio.example.invalid");
    await savedInfo.getByRole("button", { name: "Save entry", exact: true }).click();
    await expect(savedInfo.getByRole("status")).toContainText("Entry saved");
    await savedInfo.getByRole("button", { name: "Close saved info" }).click();

    await page.getByRole("button", { name: "Backup & Restore", exact: true }).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export Selected Data", exact: true }).click();
    const status = page.getByRole("status").filter({ hasText: "Backup downloaded successfully." });
    const alert = page.getByRole("alert");
    await expect.poll(async () => await status.count() + await alert.count()).toBe(1);
    if (await alert.count()) throw new Error(await alert.allTextContents().then(text => text.join(" ")));
    const download = await downloadPromise;
    const downloadPath = path.join(profileDir, "exported-backup.json");
    await download.saveAs(downloadPath);
    const backup = JSON.parse(await readFile(downloadPath, "utf8"));
    expect(backup.app).toBe("easyApply");
    expect(backup.formatVersion).toBe(2);
    expect(backup.metadata.categories).toEqual(expect.arrayContaining(["profiles", "applications", "activeProfileId", "answerLibrary", "customEntries", "learningPreferences", "resumes"]));
    expect(Object.keys(backup.data).sort()).toEqual([...backup.metadata.categories].sort());
    expect(backup.data.profiles[0].values.fullName).toBe("Test Applicant");
    expect(backup.data.profiles[0].values.university).toBe("Example University");
    expect(backup.data.answerLibrary[0].question).toBe("What makes you a good fit?");
    expect(backup.data.applications[0].company).toBe("Backup Journey Labs");
    expect(backup.data.customEntries[profileId][0].title).toBe("Portfolio note");
    expect(backup.data.learningPreferences[profileId]).toEqual({autoLearn:true,preselectVerified:true});
    expect(backup.data.resumes[profileId].name).toBe("backup-resume.txt");
    expect(JSON.stringify(backup)).not.toContain("password");

    // Reset only this throwaway browser profile, including the resume object store.
    await page.evaluate(async () => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ "onboarding:v2": { done: true, step: 0 } });
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase("easyapply_vault");
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("Resume database remained open during test reset."));
      });
    });
    await page.reload();
    await page.getByRole("button", { name: "Backup & Restore", exact: true }).click();
    await page.getByLabel("Choose an easyApply backup").setInputFiles(downloadPath!);
    await expect(page.getByRole("heading", { name: "Import preview" })).toBeVisible();
    await expect(page.locator(".backup-change-summary")).toContainText("Add");
    page.on("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Import Data", exact: true }).click();
    const importStatus = page.getByRole("status").filter({ hasText: "Import complete" });
    const importAlert = page.getByRole("alert");
    await expect.poll(async () => await importStatus.count() + await importAlert.count()).toBe(1);
    if (await importAlert.count()) throw new Error(await importAlert.allTextContents().then(text => text.join(" ")));

    const restored = await page.evaluate(async profileId => {
      const state = await chrome.storage.local.get(null);
      const request = indexedDB.open("easyapply_vault");
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const resume = await new Promise<unknown>((resolve, reject) => {
        const transaction = database.transaction("resumes", "readonly");
        const get = transaction.objectStore("resumes").get(profileId);
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      });
      database.close();
      return { state, resume };
    }, profileId);
    expect(restored.state.profiles[0].values.fullName).toBe("Test Applicant");
    expect(restored.state.profiles[0].values.university).toBe("Example University");
    expect(restored.state.applications[0].company).toBe("Backup Journey Labs");
    expect(restored.state["easyapply.answer-library"][0].question).toBe("What makes you a good fit?");
    expect(restored.state[`custom:${profileId}`][0].value).toBe("https://portfolio.example.invalid");
    expect(restored.state[`easyapply.learning:${profileId}`]).toBe(true);
    expect(restored.state[`easyapply.learned-autofill:${profileId}`]).toBe(true);
    expect(restored.resume).toMatchObject({ name: "backup-resume.txt", size: Buffer.byteLength("Test resume for backup workflow") });
  } finally {
    await context.close();
    await rm(profileDir, { recursive: true, force: true });
  }
});
