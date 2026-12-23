import { test, expect, chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { blankProfile, type Match } from "../src/model";

interface PlatformMetrics {
  platform: string;
  evidenceType: "synthetic-fixture";
  detected: number;
  expectedControls: number;
  expectedRecognized: number;
  duplicateIds: number;
  duplicateSignatures: number;
  duplicateRate: number;
  recognized: number;
  fillAttempted: number;
  fillSucceeded: number;
  dropdownAttempted: number;
  dropdownSucceeded: number;
  blurPersisted: boolean;
  dynamicFieldSupport: boolean | null;
  unsupportedExcluded: string[];
  autoSubmitted: boolean;
}

function measureDuplicates(matches: Match[]): { duplicateIds: number; duplicateSignatures: number; duplicateRate: number } {
  const seenIds = new Set<string>();
  let duplicateIds = 0;
  const seenSignatures = new Set<string>();
  let duplicateSignatures = 0;
  for (const match of matches) {
    if (seenIds.has(match.id)) duplicateIds++;
    else seenIds.add(match.id);
    if (match.kind !== "radio" && match.field) {
      const sig = `${match.field}::${match.kind}::${match.label.trim().toLowerCase().replace(/\s+/g, " ")}`;
      if (seenSignatures.has(sig)) duplicateSignatures++;
      else seenSignatures.add(sig);
    }
  }
  const duplicates = duplicateIds + duplicateSignatures;
  return {
    duplicateIds,
    duplicateSignatures,
    duplicateRate: matches.length ? duplicates / matches.length : 0,
  };
}

test("validates multi-platform ATS & framework fixtures (React, Angular, Vue, Shadow DOM, Dynamic) without submitting", async () => {
  const extension = path.resolve(process.env.EASYAPPLY_EXTENSION_PATH || "dist");
  const loader = (await readdir(path.join(extension, "assets"))).find((f) => f.startsWith("content.ts-loader-") && f.endsWith(".js"))!;
  const profileDir = await mkdtemp(path.resolve(".test-browser-profiles/ats-"));
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    executablePath: process.env.APPLYEASE_CHROMIUM ?? (existsSync(".browser/chrome.exe") ? path.resolve(".browser/chrome.exe") : undefined),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    viewport: { width: 1200, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });

  try {
    context.setDefaultTimeout(15000);
    const manager = await context.newPage();
    await manager.goto("chrome://extensions");
    const id = await manager.locator("extensions-item").filter({ hasText: "easyApply" }).getAttribute("id");
    expect(id).toBeTruthy();

    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${id}/settings.html`);
    const profile = blankProfile("ATS Compatibility");
    profile.values.fullName = "Asha Rao";
    profile.values.firstName = "Asha";
    profile.values.lastName = "Rao";
    profile.values.preferredName = "Ash";
    profile.values.email = "asha.rao@example.invalid";
    profile.values.mobile = "+919876543210";
    profile.values.city = "Bengaluru";
    profile.values.state = "Karnataka";
    profile.values.country = "India";
    profile.values.linkedin = "https://www.linkedin.com/in/asha-rao";
    profile.values.github = "https://github.com/asharao";
    profile.values.portfolio = "https://asharao.example.invalid";
    profile.values.totalExperience = "4";
    profile.values.currentCompany = "Acme Systems";
    profile.values.currentFixedCompensation = "1800000";
    profile.values.currentVariableCompensation = "200000";
    profile.values.currentEquity = "500000";
    profile.values.expectedSalary = "2500000";
    profile.values.noticePeriod = "30 days";
    profile.values.currentLocation = "Bengaluru, Karnataka";
    profile.values.previouslyEmployed = "No";
    profile.values.disclosuresEnabled = "yes";
    profile.values.voluntaryGender = "Female";
    profile.values.dob = "1999-05-15";
    profile.values.workMode = "Hybrid";
    await settings.evaluate(async (p) => {
      await chrome.storage.local.set({ profiles: [p], activeProfileId: p.id, "onboarding:v2": { done: true, step: 0 } });
    }, profile);

    const site = await context.newPage();
    const url = "http://127.0.0.1:4174/test-form.html?ats";
    const metrics: PlatformMetrics[] = [];

    const scanAndFill = async (pageUrl: string) => {
      const tabId = await settings.evaluate(async ({ pageUrl, loader }) => {
        const tab = (await chrome.tabs.query({})).find((t) => t.url === pageUrl)!;
        await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: [`assets/${loader}`] });
        return tab.id!;
      }, { pageUrl, loader });
      await expect.poll(() => settings.evaluate(async (id) => {
        try { return (await chrome.tabs.sendMessage(id, { type: "ping" }))?.ready; } catch { return false; }
      }, tabId)).toBe(true);
      const preview = await settings.evaluate(async ({ tabId, profile }) =>
        await chrome.tabs.sendMessage(tabId, { type: "detect", profileId: profile.id, values: profile.values }) as { matches: Match[]; scanId: string },
      { tabId, profile });
      const selectedMatches = preview.matches.filter((m) => m.selected && !m.blocked);
      const result = await settings.evaluate(async ({ tabId, scanId, selectedMatches }) =>
        await chrome.tabs.sendMessage(tabId, { type: "fill", scanId, confirmSensitive: false, matches: selectedMatches }) as {
          filled: number;
          errors: string[];
          report?: Array<{ id: string; status: string }>;
        },
      { tabId, scanId: preview.scanId, selectedMatches });
      return { tabId, preview, selectedMatches, result };
    };

    // 1. Lever + Vue-style v-select + dynamic field
    await site.goto(`${url}=lever`);
    await site.evaluate(() => {
      (window as unknown as { submitted: boolean }).submitted = false;
      document.body.innerHTML = `<form onsubmit="window.submitted=true;return false">
        <label>Full name<input id="lv-name" name="name" required /></label>
        <label>Email<input id="lv-email" type="email" name="email" /></label>
        <label>Phone<input id="lv-phone" name="phone" /></label>
        <label>LinkedIn URL<input id="lv-li" name="urls[LinkedIn]" /></label>
        <label>GitHub URL<input id="lv-gh" name="urls[GitHub]" /></label>
        <div class="v-select" id="lv-mode-wrap">
          <label id="lv-mode-lbl">Work mode</label>
          <input type="search" role="combobox" aria-labelledby="lv-mode-lbl" aria-expanded="false" aria-controls="lv-mode-list" />
          <div role="listbox" id="lv-mode-list" style="display:none">
            <div role="option" data-value="Remote">Remote</div>
            <div role="option" data-value="Hybrid">Hybrid</div>
          </div>
        </div>
        <label>Resume<input type="file" id="lv-file" accept=".pdf" /></label>
        <button id="lv-more" type="button">Add portfolio</button>
        <button type="submit">Submit application</button>
      </form>`;
      const wrap = document.getElementById("lv-mode-wrap")!;
      const combo = wrap.querySelector<HTMLInputElement>("[role='combobox']")!;
      const list = document.getElementById("lv-mode-list")!;
      combo.addEventListener("click", () => { combo.setAttribute("aria-expanded", "true"); list.style.display = "block"; });
      list.querySelectorAll<HTMLElement>("[role='option']").forEach((opt) => {
        opt.addEventListener("click", () => { combo.value = opt.textContent!; combo.setAttribute("aria-expanded", "false"); list.style.display = "none"; });
      });
      document.getElementById("lv-more")!.addEventListener("click", () => {
        const wrap = document.createElement("label");
        wrap.innerHTML = 'Portfolio website<input id="lv-port" />';
        document.querySelector("form")!.append(wrap);
      });
    });
    const lever1 = await scanAndFill(`${url}=lever`);
    await site.locator("#lv-name").focus();
    await site.locator("#lv-name").blur();
    await expect(site.locator("#lv-name")).toHaveValue("Asha Rao");
    await expect(site.locator("#lv-email")).toHaveValue("asha.rao@example.invalid");
    await expect(site.locator("#lv-li")).toHaveValue("https://www.linkedin.com/in/asha-rao");
    await expect(site.locator("#lv-gh")).toHaveValue("https://github.com/asharao");
    await expect(site.locator("#lv-mode-wrap input")).toHaveValue("Hybrid");
    const leverFileMatches = lever1.preview.matches.filter((m) => m.kind === "file");
    const leverFileExcluded = leverFileMatches.length === 1 && leverFileMatches.every((m) => !m.selected);
    expect(leverFileExcluded).toBe(true);
    await site.locator("#lv-more").click();
    const leverDyn = await scanAndFill(`${url}=lever`);
    await site.locator("#lv-port").focus();
    await site.locator("#lv-port").blur();
    await expect(site.locator("#lv-port")).toHaveValue("https://asharao.example.invalid");
    const leverDupes = measureDuplicates(lever1.preview.matches);
    const leverBlurOk =
      (await site.locator("#lv-name").inputValue()) === "Asha Rao" &&
      (await site.locator("#lv-port").inputValue()) === "https://asharao.example.invalid" &&
      (await site.locator("#lv-mode-wrap input").inputValue()) === "Hybrid";
    metrics.push({
      platform: "Lever (Vue v-select + Dynamic)",
      evidenceType: "synthetic-fixture",
      detected: lever1.preview.matches.length,
      expectedControls: 7,
      expectedRecognized: 6,
      ...leverDupes,
      recognized: lever1.preview.matches.filter((m) => m.field).length,
      fillAttempted: lever1.selectedMatches.length,
      fillSucceeded: lever1.result.filled,
      dropdownAttempted: 1,
      dropdownSucceeded: (await site.locator("#lv-mode-wrap input").inputValue()) === "Hybrid" ? 1 : 0,
      blurPersisted: leverBlurOk,
      dynamicFieldSupport: leverDyn.result.filled === 1 && (await site.locator("#lv-port").inputValue()) === "https://asharao.example.invalid",
      unsupportedExcluded: leverFileExcluded ? ["file (unselected, manual upload only)"] : [],
      autoSubmitted: await site.evaluate(() => (window as unknown as { submitted: boolean }).submitted),
    });

    // 2. Ashby (Preferred vs Legal Name + Date + Native Select)
    await site.goto(`${url}=ashby`);
    await site.evaluate(() => {
      (window as unknown as { abState: { submitted: boolean; blurred: Record<string, string> } }).abState = { submitted: false, blurred: {} };
      document.body.innerHTML = `<form onsubmit="window.abState.submitted=true;return false">
        <label>Legal Name<input id="ab-legal" /></label>
        <label>Preferred Name (if applicable)<input id="ab-pref" /></label>
        <label>Date of Birth<input id="ab-dob" type="date" /></label>
        <label>City<select id="ab-city"><option value="">Select</option><option value="BLR">Bengaluru</option><option value="MUM">Mumbai</option></select></label>
      </form>`;
      for (const id of ["ab-legal", "ab-pref", "ab-dob", "ab-city"]) {
        const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement;
        el.addEventListener("blur", () => {
          (window as unknown as { abState: { blurred: Record<string, string> } }).abState.blurred[id] = el.value;
        });
      }
    });
    const ashby = await scanAndFill(`${url}=ashby`);
    for (const id of ["ab-legal", "ab-pref", "ab-dob", "ab-city"]) {
      await site.locator(`#${id}`).focus();
      await site.locator(`#${id}`).blur();
    }
    await expect(site.locator("#ab-legal")).toHaveValue("Asha Rao");
    await expect(site.locator("#ab-pref")).toHaveValue("Ash");
    await expect(site.locator("#ab-dob")).toHaveValue("1999-05-15");
    await expect(site.locator("#ab-city")).toHaveValue("BLR");
    const abState = await site.evaluate(() => (window as unknown as { abState: { submitted: boolean; blurred: Record<string, string> } }).abState);
    const ashbyDupes = measureDuplicates(ashby.preview.matches);
    metrics.push({
      platform: "Ashby (Preferred Name + Date + Native Select)",
      evidenceType: "synthetic-fixture",
      detected: ashby.preview.matches.length,
      expectedControls: 4,
      expectedRecognized: 4,
      ...ashbyDupes,
      recognized: ashby.preview.matches.filter((m) => m.field).length,
      fillAttempted: ashby.selectedMatches.length,
      fillSucceeded: ashby.result.filled,
      dropdownAttempted: 1,
      dropdownSucceeded: (await site.locator("#ab-city").inputValue()) === "BLR" ? 1 : 0,
      blurPersisted:
        abState.blurred["ab-legal"] === "Asha Rao" &&
        abState.blurred["ab-pref"] === "Ash" &&
        abState.blurred["ab-dob"] === "1999-05-15" &&
        abState.blurred["ab-city"] === "BLR",
      dynamicFieldSupport: null,
      unsupportedExcluded: [],
      autoSubmitted: abState.submitted,
    });

    // 3. Workday (Shadow DOM controls + Next Step monitor)
    await site.goto(`${url}=workday`);
    await site.evaluate(() => {
      document.body.innerHTML = "";
      (window as unknown as { wdState: { name: string; country: string; blurred: boolean; submitted: boolean } }).wdState = { name: "", country: "", blurred: false, submitted: false };
      const host = document.createElement("div");
      const shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `<form onsubmit="window.wdState.submitted=true;return false">
        <label for="wd-first">First Name</label><input id="wd-first" />
        <label id="wd-country-lbl">Country</label>
        <div data-automation-id="countryDropdown" role="combobox" aria-labelledby="wd-country-lbl" aria-haspopup="listbox" aria-expanded="false" aria-controls="wd-list" style="border:1px solid;padding:4px">Select One</div>
        <div role="listbox" id="wd-list" style="display:none"><div role="option" data-value="IN">India</div><div role="option" data-value="US">United States</div></div>
        <button id="wd-next" type="button">Next</button>
      </form>`;
      const input = shadow.getElementById("wd-first") as HTMLInputElement;
      input.addEventListener("input", () => { (window as unknown as { wdState: { name: string } }).wdState.name = input.value; });
      input.addEventListener("blur", () => { (window as unknown as { wdState: { blurred: boolean } }).wdState.blurred = true; });
      const dd = shadow.querySelector<HTMLElement>("[data-automation-id='countryDropdown']")!;
      const list = shadow.getElementById("wd-list")!;
      dd.addEventListener("click", () => { dd.setAttribute("aria-expanded", "true"); list.style.display = "block"; });
      list.querySelectorAll<HTMLElement>("[role='option']").forEach((opt) => {
        opt.addEventListener("click", () => {
          dd.textContent = opt.textContent;
          dd.setAttribute("data-selected-value", opt.getAttribute("data-value")!);
          dd.setAttribute("aria-expanded", "false");
          list.style.display = "none";
          (window as unknown as { wdState: { country: string } }).wdState.country = opt.getAttribute("data-value")!;
        });
      });
      document.body.append(host);
    });
    const workday = await scanAndFill(`${url}=workday`);
    const wdState = await site.evaluate(() => (window as unknown as { wdState: { name: string; country: string; blurred: boolean; submitted: boolean } }).wdState);
    expect(wdState).toEqual({ name: "Asha", country: "IN", blurred: true, submitted: false });
    const wdDupes = measureDuplicates(workday.preview.matches);
    metrics.push({
      platform: "Workday (Shadow DOM)",
      evidenceType: "synthetic-fixture",
      detected: workday.preview.matches.length,
      expectedControls: 2,
      expectedRecognized: 2,
      ...wdDupes,
      recognized: workday.preview.matches.filter((m) => m.field).length,
      fillAttempted: workday.selectedMatches.length,
      fillSucceeded: workday.result.filled,
      dropdownAttempted: 1,
      dropdownSucceeded: wdState.country === "IN" ? 1 : 0,
      blurPersisted: wdState.blurred && wdState.name === "Asha" && wdState.country === "IN",
      dynamicFieldSupport: null,
      unsupportedExcluded: [],
      autoSubmitted: wdState.submitted,
    });

    // 4. SmartRecruiters (Angular mat-select + blur persistence)
    await site.goto(`${url}=smartrecruiters`);
    await site.evaluate(() => {
      (window as unknown as { srState: { ngDirty: boolean; submitted: boolean; email: string } }).srState = { ngDirty: false, submitted: false, email: "" };
      document.body.innerHTML = `<form onsubmit="window.srState.submitted=true;return false">
        <label>First name<input id="sr-first" /></label>
        <label>Email<input id="sr-email" type="email" /></label>
        <mat-select id="sr-state" role="combobox" aria-label="State" aria-expanded="false" aria-controls="sr-panel"><span class="mat-select-value-text">Select state</span></mat-select>
        <div role="listbox" id="sr-panel" style="display:none"><mat-option role="option" data-value="KA">Karnataka</mat-option><mat-option role="option" data-value="MH">Maharashtra</mat-option></div>
      </form>`;
      const first = document.getElementById("sr-first")!;
      first.addEventListener("blur", () => { (window as unknown as { srState: { ngDirty: boolean } }).srState.ngDirty = true; });
      const email = document.getElementById("sr-email") as HTMLInputElement;
      email.addEventListener("blur", () => { (window as unknown as { srState: { email: string } }).srState.email = email.value; });
      const mat = document.getElementById("sr-state")!;
      const panel = document.getElementById("sr-panel")!;
      mat.addEventListener("click", () => { mat.setAttribute("aria-expanded", "true"); panel.style.display = "block"; });
      panel.querySelectorAll<HTMLElement>("mat-option").forEach((opt) => {
        opt.addEventListener("click", () => {
          mat.querySelector(".mat-select-value-text")!.textContent = opt.textContent;
          mat.setAttribute("data-selected-value", opt.getAttribute("data-value")!);
          mat.setAttribute("aria-expanded", "false");
          panel.style.display = "none";
        });
      });
    });
    const sr = await scanAndFill(`${url}=smartrecruiters`);
    await site.locator("#sr-email").focus();
    await site.locator("#sr-email").blur();
    await expect(site.locator("#sr-first")).toHaveValue("Asha");
    await expect(site.locator("#sr-email")).toHaveValue("asha.rao@example.invalid");
    await expect(site.locator("#sr-state")).toHaveAttribute("data-selected-value", "KA");
    await expect(site.locator("#sr-state .mat-select-value-text")).toHaveText("Karnataka");
    const srState = await site.evaluate(() => (window as unknown as { srState: { ngDirty: boolean; submitted: boolean; email: string } }).srState);
    const srDupes = measureDuplicates(sr.preview.matches);
    metrics.push({
      platform: "SmartRecruiters (Angular mat-select)",
      evidenceType: "synthetic-fixture",
      detected: sr.preview.matches.length,
      expectedControls: 3,
      expectedRecognized: 3,
      ...srDupes,
      recognized: sr.preview.matches.filter((m) => m.field).length,
      fillAttempted: sr.selectedMatches.length,
      fillSucceeded: sr.result.filled,
      dropdownAttempted: 1,
      dropdownSucceeded: (await site.locator("#sr-state").getAttribute("data-selected-value")) === "KA" ? 1 : 0,
      blurPersisted: srState.ngDirty && srState.email === "asha.rao@example.invalid" && (await site.locator("#sr-first").inputValue()) === "Asha",
      dynamicFieldSupport: null,
      unsupportedExcluded: ["cross-origin embedded frames require top-frame / iframe host support"],
      autoSubmitted: srState.submitted,
    });

    // 5. LinkedIn Easy Apply (Modal multi-control + experience + phone + radio + Next guard)
    await site.goto(`${url}=linkedin`);
    await site.evaluate(() => {
      (window as unknown as { liState: { blurred: Record<string, string>; nextClicked: boolean } }).liState = { blurred: {}, nextClicked: false };
      document.body.innerHTML = `<div role="dialog" class="artdeco-modal">
        <label>Email address<input id="li-email" /></label>
        <div class="fb-dash-form-element">
          <label>Phone country code<select id="li-code"><option value="">Choose</option><option value="+91">India (+91)</option><option value="+1">US (+1)</option></select></label>
          <label>Mobile phone number<input id="li-phone" maxlength="10" /></label>
        </div>
        <label>How many years of work experience do you have?<input id="li-exp" /></label>
        <fieldset><legend>Work Mode</legend><label><input type="radio" name="li-mode" value="Hybrid" />Hybrid</label><label><input type="radio" name="li-mode" value="Remote" />Remote</label></fieldset>
        <button id="li-next" type="button">Next</button>
      </div>`;
      for (const id of ["li-email", "li-code", "li-phone", "li-exp"]) {
        const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement;
        el.addEventListener("blur", () => {
          (window as unknown as { liState: { blurred: Record<string, string> } }).liState.blurred[id] = el.value;
        });
      }
      document.getElementById("li-next")!.addEventListener("click", () => {
        (window as unknown as { liState: { nextClicked: boolean } }).liState.nextClicked = true;
      });
    });
    const li = await scanAndFill(`${url}=linkedin`);
    for (const id of ["li-email", "li-code", "li-phone", "li-exp"]) {
      await site.locator(`#${id}`).focus();
      await site.locator(`#${id}`).blur();
    }
    await expect(site.locator("#li-email")).toHaveValue("asha.rao@example.invalid");
    await expect(site.locator("#li-code")).toHaveValue("+91");
    await expect(site.locator("#li-phone")).toHaveValue("9876543210");
    await expect(site.locator("#li-exp")).toHaveValue("4");
    await expect(site.locator('input[name="li-mode"][value="Hybrid"]')).toBeChecked();
    const liState = await site.evaluate(() => (window as unknown as { liState: { blurred: Record<string, string>; nextClicked: boolean } }).liState);
    const liDupes = measureDuplicates(li.preview.matches);
    metrics.push({
      platform: "LinkedIn Easy Apply (Modal Fixture)",
      evidenceType: "synthetic-fixture",
      detected: li.preview.matches.length,
      expectedControls: 6,
      expectedRecognized: 5,
      ...liDupes,
      recognized: li.preview.matches.filter((m) => m.field).length,
      fillAttempted: li.selectedMatches.length,
      fillSucceeded: li.result.filled,
      dropdownAttempted: 1,
      dropdownSucceeded: (await site.locator("#li-code").inputValue()) === "+91" ? 1 : 0,
      blurPersisted:
        liState.blurred["li-email"] === "asha.rao@example.invalid" &&
        liState.blurred["li-code"] === "+91" &&
        liState.blurred["li-phone"] === "9876543210" &&
        liState.blurred["li-exp"] === "4",
      dynamicFieldSupport: null,
      unsupportedExcluded: [],
      autoSubmitted: liState.nextClicked,
    });

    // 6. Eightfold / Custom React ATS (div labels, 0/200 counters, validation errors, comboboxes & radios)
    await site.goto(`${url}=eightfold`);
    await site.evaluate(() => {
      (window as unknown as { efState: { submitted: boolean; blurred: Record<string, string> } }).efState = { submitted: false, blurred: {} };
      document.body.innerHTML = `<form onsubmit="window.efState.submitted=true;return false">
        <div class="field-card"><div class="label-row"><div>Current Company <span>*</span></div></div><div class="input-wrap"><div><input id="ef-company" maxlength="200" /></div></div><p>This field is required.</p><span>0/200</span></div>
        <div class="field-card"><div>Current Fixed Compensation *</div><div class="input-wrap"><input id="ef-fixed" maxlength="200" /></div><p>This field is required.</p><span>0/200</span></div>
        <div class="field-card"><div>Current Variable Compensation *</div><div class="input-wrap"><input id="ef-variable" maxlength="200" /></div><p>This field is required.</p><span>0/200</span></div>
        <div class="field-card"><div>Current Unvested Options/RSU value *</div><div class="input-wrap"><input id="ef-rsu" maxlength="200" /></div><span>0/200</span></div>
        <div class="field-card"><div>Expected CTC *</div><div class="input-wrap"><input id="ef-expected" maxlength="200" /></div><span>0/200</span></div>
        <div class="field-card">
          <div>Current Notice Period *</div>
          <div class="combo-wrap"><input id="ef-notice" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="ef-notice-list" readonly /></div>
          <div role="listbox" id="ef-notice-list" style="display:none">
            <div role="option" data-value="immediate">Immediate</div>
            <div role="option" data-value="1m">1 Month</div>
            <div role="option" data-value="2m">2 Months</div>
          </div>
        </div>
        <div class="field-card">
          <div>Gender *</div>
          <div class="combo-wrap"><input id="ef-gender" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="ef-gender-list" /></div>
          <p>This field is required.</p>
          <p>This field is required.</p>
          <div role="listbox" id="ef-gender-list" style="display:none">
            <div role="option" data-value="Male">Male</div>
            <div role="option" data-value="Female">Female</div>
            <div role="option" data-value="Prefer not to say">Prefer not to say</div>
          </div>
        </div>
        <div class="field-card"><div>Current Location *</div><div class="input-wrap"><input id="ef-location" maxlength="200" /></div><span>0/200</span></div>
        <div class="field-card" role="radiogroup">
          <div>Were you previously employed at PhonePe? (as a Full-Time / contract / Intern) *</div>
          <p>This field is required.</p>
          <p>This field is required.</p>
          <div role="radio" id="ef-prev-yes" aria-checked="false" data-value="Yes">Yes</div>
          <div role="radio" id="ef-prev-no" aria-checked="false" data-value="No">No</div>
        </div>
      </form>`;
      for (const id of ["ef-company", "ef-fixed", "ef-variable", "ef-rsu", "ef-expected", "ef-location"]) {
        const el = document.getElementById(id) as HTMLInputElement;
        el.addEventListener("blur", () => {
          (window as unknown as { efState: { blurred: Record<string, string> } }).efState.blurred[id] = el.value;
        });
      }
      const wireCombo = (inputId: string, listId: string) => {
        const input = document.getElementById(inputId) as HTMLInputElement;
        const list = document.getElementById(listId)!;
        input.addEventListener("click", () => { input.setAttribute("aria-expanded", "true"); list.style.display = "block"; });
        list.querySelectorAll<HTMLElement>("[role='option']").forEach((opt) => {
          opt.addEventListener("click", () => {
            input.value = opt.textContent!;
            input.setAttribute("data-selected-value", opt.getAttribute("data-value")!);
            input.setAttribute("aria-expanded", "false");
            list.style.display = "none";
          });
        });
      };
      wireCombo("ef-notice", "ef-notice-list");
      wireCombo("ef-gender", "ef-gender-list");
      document.querySelectorAll<HTMLElement>("[role='radio']").forEach((radio) => {
        radio.addEventListener("click", () => {
          document.querySelectorAll<HTMLElement>("[role='radio']").forEach((peer) => peer.setAttribute("aria-checked", "false"));
          radio.setAttribute("aria-checked", "true");
        });
      });
    });
    const ef = await scanAndFill(`${url}=eightfold`);
    for (const id of ["ef-company", "ef-fixed", "ef-variable", "ef-rsu", "ef-expected", "ef-location"]) {
      await site.locator(`#${id}`).focus();
      await site.locator(`#${id}`).blur();
    }
    await expect(site.locator("#ef-company")).toHaveValue("Acme Systems");
    await expect(site.locator("#ef-fixed")).toHaveValue("1800000");
    await expect(site.locator("#ef-variable")).toHaveValue("200000");
    await expect(site.locator("#ef-rsu")).toHaveValue("500000");
    await expect(site.locator("#ef-expected")).toHaveValue("2500000");
    await expect(site.locator("#ef-notice")).toHaveValue("1 Month");
    await expect(site.locator("#ef-notice")).toHaveAttribute("data-selected-value", "1m");
    await expect(site.locator("#ef-gender")).toHaveValue("Female");
    await expect(site.locator("#ef-gender")).toHaveAttribute("data-selected-value", "Female");
    await expect(site.locator("#ef-location")).toHaveValue("Bengaluru, Karnataka");
    await expect(site.locator("#ef-prev-no")).toHaveAttribute("aria-checked", "true");
    await expect(site.locator("#ef-prev-yes")).toHaveAttribute("aria-checked", "false");
    const efState = await site.evaluate(() => (window as unknown as { efState: { submitted: boolean; blurred: Record<string, string> } }).efState);
    const efDupes = measureDuplicates(ef.preview.matches);
    metrics.push({
      platform: "Eightfold / Custom React ATS (9-field compensation & screening)",
      evidenceType: "synthetic-fixture",
      detected: ef.preview.matches.length,
      expectedControls: 10,
      expectedRecognized: 10,
      ...efDupes,
      recognized: ef.preview.matches.filter((m) => m.field).length,
      fillAttempted: ef.selectedMatches.length,
      fillSucceeded: ef.result.filled,
      dropdownAttempted: 2,
      dropdownSucceeded:
        ((await site.locator("#ef-notice").getAttribute("data-selected-value")) === "1m" ? 1 : 0) +
        ((await site.locator("#ef-gender").getAttribute("data-selected-value")) === "Female" ? 1 : 0),
      blurPersisted:
        efState.blurred["ef-company"] === "Acme Systems" &&
        efState.blurred["ef-fixed"] === "1800000" &&
        efState.blurred["ef-variable"] === "200000" &&
        efState.blurred["ef-rsu"] === "500000" &&
        efState.blurred["ef-expected"] === "2500000" &&
        efState.blurred["ef-location"] === "Bengaluru, Karnataka",
      dynamicFieldSupport: null,
      unsupportedExcluded: [],
      autoSubmitted: efState.submitted,
    });

    // Save deterministic synthetic fixture metrics separately from live ATS scans
    await mkdir(path.resolve("test-results/compatibility"), { recursive: true });
    await writeFile(
      path.resolve("test-results/compatibility/fixtures.json"),
      JSON.stringify(
        {
          evidenceType: "synthetic-fixture",
          note: "Local Chromium synthetic fixtures only; does not prove live employer ATS compatibility or backend acceptance.",
          generatedAt: new Date().toISOString(),
          platforms: metrics,
        },
        null,
        2,
      ),
    );
    for (const row of metrics) {
      expect(row.detected, `${row.platform}: detected vs expectedControls`).toBe(row.expectedControls);
      expect(row.recognized, `${row.platform}: recognized vs expectedRecognized`).toBe(row.expectedRecognized);
      expect(row.duplicateIds, `${row.platform}: duplicate IDs`).toBe(0);
      expect(row.duplicateSignatures, `${row.platform}: duplicate signatures`).toBe(0);
      expect(row.duplicateRate, `${row.platform}: duplicate rate`).toBe(0);
      expect(row.fillSucceeded, `${row.platform}: fill succeeded`).toBe(row.fillAttempted);
      expect(row.dropdownSucceeded, `${row.platform}: dropdown succeeded`).toBe(row.dropdownAttempted);
      expect(row.blurPersisted, `${row.platform}: blur persistence`).toBe(true);
      expect(row.autoSubmitted, `${row.platform}: no auto-submit`).toBe(false);
    }
  } finally {
    await context.close();
  }
});
