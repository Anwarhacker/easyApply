import { test, expect, chromium } from "@playwright/test";
import path from "node:path";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { blankProfile, type Match } from "../src/model";

test("deduplicates Zoho nested dropdowns, resolves component labels, syncs React/Angular controls, and enforces safety guards", async () => {
  const extension = path.resolve(process.env.EASYAPPLY_EXTENSION_PATH || "dist");
  const loader = (await readdir(path.join(extension, "assets"))).find(
    (name) => name.startsWith("content.ts-loader-") && name.endsWith(".js"),
  )!;
  const context = await chromium.launchPersistentContext(
    path.resolve(".test-browser-profiles/zoho-controls-" + Date.now()),
    {
      channel: "chromium",
      executablePath:
        process.env.APPLYEASE_CHROMIUM ??
        (existsSync(".browser/chrome.exe")
          ? path.resolve(".browser/chrome.exe")
          : undefined),
      headless: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
      ],
    },
  );
  try {
    const manager = await context.newPage();
    await manager.goto("chrome://extensions");
    const card = manager
      .locator("extensions-item")
      .filter({ hasText: "easyApply" });
    await expect(card).toBeVisible();
    const id = await card.getAttribute("id");
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${id}/settings.html`);

    const site = await context.newPage();
    const url = "http://127.0.0.1:4174/test-form.html?zoho-controls";
    await site.goto(url);

    await site.evaluate(() => {
      document.body.innerHTML = `
        <form id="zoho-like">
          <div class="crc-form-row">
            <crux-picklist-component data-zcqa="rec_Salutation" cx-prop-label="Salutation">
              <lyte-dropdown lt-prop-placeholder="-None-">
                <div class="lyteDummyEventContainer" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="Salutation">-None-</div>
                <lyte-drop-box class="lyteDropdownHidden" style="display:none">
                  <lyte-drop-body id="Salutation" role="listbox">Loading</lyte-drop-body>
                </lyte-drop-box>
              </lyte-dropdown>
            </crux-picklist-component>
          </div>
          <div class="crc-form-row">
            <crux-phone-component data-zcqa="rec_Mobile" cx-prop-label="Mobile">
              <lyte-dropdown lt-prop-selected="IN">
                <div class="lyteDummyEventContainer" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="MobileCode">(+91)</div>
                <lyte-drop-box class="lyteDropdownHidden" style="display:none">
                  <input id="code-search" placeholder="Search country with dial code" />
                  <lyte-drop-body id="MobileCode" role="listbox">India +91</lyte-drop-body>
                </lyte-drop-box>
              </lyte-dropdown>
              <lyte-input data-zcqa="manual_Mobile"><input id="zoho-mobile" name="rec-form_mobile" type="text" /></lyte-input>
            </crux-phone-component>
          </div>
          <div class="crc-form-row">
            <crux-number-component data-zcqa="rec_Current_Salary" cx-prop-label="Current Salary">
              <lyte-input data-zcqa="manual_Current_Salary" lt-prop-label="INR">
                <input id="zoho-salary" name="rec-form_salary" type="text" />
              </lyte-input>
            </crux-number-component>
          </div>
          <div class="crc-form-row">
            <crux-lookup-component data-zcqa="rec_City" cx-prop-label="City">
              <lyte-autocomplete lt-prop-label="value">
                <lyte-dropdown lt-prop-selected="">
                  <div class="lyteDummyEventContainer" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="CityList">
                    <lyte-drop-button><lyte-input><input id="zoho-city" type="text" /></lyte-input></lyte-drop-button>
                  </div>
                  <lyte-drop-box class="lyteDropdownHidden" style="display:none">
                    <lyte-drop-body id="CityList" role="listbox">No Results Found</lyte-drop-body>
                  </lyte-drop-box>
                </lyte-dropdown>
              </lyte-autocomplete>
            </crux-lookup-component>
          </div>
          <rec-multi-radio-component data-zcqa="rec_exp_radio" cx-prop-label="What is your total years of experience?">
            <lyte-radiobutton lt-prop-label="0-3"><label class="lyteRadioBtn"><input type="radio" name="zoho-exp" value="0-3" aria-labelledby="exp-0-3" /><span id="exp-0-3">0-3</span></label></lyte-radiobutton>
            <lyte-radiobutton lt-prop-label="3-5"><label class="lyteRadioBtn"><input type="radio" name="zoho-exp" value="3-5" aria-labelledby="exp-3-5" /><span id="exp-3-5">3-5</span></label></lyte-radiobutton>
          </rec-multi-radio-component>
          <rec-captcha-component data-zcqa="rec_$Captcha" cx-prop-label="CAPTCHA">
            <lyte-input><input id="zoho-captcha" placeholder="Type below image text" /></lyte-input>
          </rec-captcha-component>
          <div>
            <label for="s2-country">Country</label>
            <select id="s2-country" class="select2-hidden-accessible" style="width:1px;height:1px;position:absolute;opacity:0"><option value="">Select</option><option value="IN">India</option></select>
            <span class="select2-container" role="combobox" aria-haspopup="listbox" aria-expanded="false" style="display:inline-block;width:180px;height:28px;border:1px solid">Select</span>
          </div>
          <label>Skills<input id="react-checkbox" type="checkbox" value="React" /></label>
          <label>First name<input id="ng-firstname" name="firstName" /></label>
          <label>Email<input id="aria-ro-email" aria-readonly="true" /></label>
          <div inert><label>Last name<input id="inert-lastname" /></label></div>
        </form>
      `;

      // Wire Zoho Salutation dropdown interaction
      const salutationDropdown = document.querySelector<HTMLElement>('[data-zcqa="rec_Salutation"] lyte-dropdown')!;
      const salutationTrigger = salutationDropdown.querySelector<HTMLElement>('[role="combobox"]')!;
      const salutationBox = salutationDropdown.querySelector<HTMLElement>("lyte-drop-box")!;
      const salutationBody = salutationDropdown.querySelector<HTMLElement>("lyte-drop-body")!;
      salutationTrigger.addEventListener("click", () => {
        salutationTrigger.setAttribute("aria-expanded", "true");
        salutationBox.style.display = "block";
        salutationBody.innerHTML = `<lyte-drop-item role="option" data-value="Mr.">Mr.</lyte-drop-item><lyte-drop-item role="option" data-value="Ms.">Ms.</lyte-drop-item>`;
        salutationBody.querySelectorAll<HTMLElement>("lyte-drop-item").forEach((item) => {
          item.addEventListener("click", () => {
            const val = item.getAttribute("data-value")!;
            salutationDropdown.setAttribute("lt-prop-selected", val);
            salutationTrigger.textContent = val;
            salutationTrigger.setAttribute("aria-expanded", "false");
            salutationBox.style.display = "none";
          });
        });
      });

      // Track React-like checkbox click/onChange and Angular-style ngModel dirty/touched events
      (window as unknown as { frameworkLog: Record<string, unknown> }).frameworkLog = { checkboxClicked: false, ngInput: false, ngBlur: false };
      document.getElementById("react-checkbox")!.addEventListener("click", () => {
        (window as unknown as { frameworkLog: Record<string, unknown> }).frameworkLog.checkboxClicked = true;
      });
      const ngInput = document.getElementById("ng-firstname")!;
      ngInput.addEventListener("input", () => {
        (window as unknown as { frameworkLog: Record<string, unknown> }).frameworkLog.ngInput = true;
      });
      ngInput.addEventListener("blur", () => {
        (window as unknown as { frameworkLog: Record<string, unknown> }).frameworkLog.ngBlur = true;
      });
    });

    const tabId = await settings.evaluate(async ({ url, loader }) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === url)!;
      await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: [`assets/${loader}`] });
      return tab.id!;
    }, { url, loader });
    await expect.poll(() => settings.evaluate(async (id) => {
      try { return (await chrome.tabs.sendMessage(id, { type: "ping" }))?.ready; } catch { return false; }
    }, tabId)).toBe(true);

    const profile = blankProfile("Zoho Test");
    profile.values.salutation = "Mr.";
    profile.values.firstName = "Asha";
    profile.values.lastName = "Rao";
    profile.values.mobile = "9876543210";
    profile.values.currentSalary = "600000";
    profile.values.city = "Bengaluru";
    profile.values.country = "India";
    profile.values.totalExperience = "2";
    profile.values.skills = "React";
    profile.values.email = "asha@example.com";

    const preview = await settings.evaluate(async ({ tabId, profile }) =>
      await chrome.tabs.sendMessage(tabId, {
        type: "detect",
        profileId: profile.id,
        values: profile.values,
      }) as { matches: Match[]; scanId: string },
    { tabId, profile });

    // Exactly 1 Salutation, 2 Mobile (code dropdown + number input), 1 Current Salary, 1 City, 2 Experience radios, 1 Select2 Country, 1 Checkbox, 1 First name, 1 aria-readonly Email = 11 total.
    // Captcha and inert Last name must not appear.
    expect(preview.matches.filter((m) => m.field === "salutation")).toHaveLength(1);
    expect(preview.matches.filter((m) => m.field === "city")).toHaveLength(1);
    expect(preview.matches.filter((m) => m.field === "country")).toHaveLength(1);
    expect(preview.matches.some((m) => /captcha/i.test(m.label))).toBe(false);
    expect(preview.matches.some((m) => m.label === "Last name")).toBe(false);

    const salutation = preview.matches.find((m) => m.field === "salutation")!;
    expect(salutation.label).toBe("Salutation");
    expect(salutation.selected).toBe(true);

    const salary = preview.matches.find((m) => m.field === "currentSalary")!;
    expect(salary.label).toBe("Current Salary");
    expect(salary.selected).toBe(true);

    const city = preview.matches.find((m) => m.field === "city")!;
    expect(city.label).toBe("City");
    expect(city.blocked).toBe(false);

    const mobileSelect = preview.matches.find((m) => m.field === "mobile" && m.kind === "select")!;
    expect(mobileSelect.blocked).toBe(true);
    expect(mobileSelect.reason).toContain("Already filled");

    const roEmail = preview.matches.find((m) => m.field === "email")!;
    expect(roEmail.blocked).toBe(true);
    expect(roEmail.reason).toContain("Read-only");

    const expRadios = preview.matches.filter((m) => m.field === "totalExperience");
    expect(expRadios).toHaveLength(2);
    expect(expRadios.filter((m) => m.selected)).toHaveLength(1);

    const fillResult = await settings.evaluate(async ({ tabId, preview }) =>
      await chrome.tabs.sendMessage(tabId, {
        type: "fill",
        scanId: preview.scanId,
        matches: preview.matches.filter((m) => m.selected && m.field !== "city" && m.field !== "country"),
        confirmSensitive: false,
      }) as { filled: number; errors: string[] },
    { tabId, preview });

    expect(fillResult.errors).toEqual([]);
    expect(fillResult.filled).toBe(6); // salutation, mobile input, salary, exp radio, checkbox, firstName
    expect(await site.locator('[data-zcqa="rec_Salutation"] lyte-dropdown').getAttribute("lt-prop-selected")).toBe("Mr.");
    await expect(site.locator("#zoho-mobile")).toHaveValue("9876543210");
    await expect(site.locator("#zoho-salary")).toHaveValue("600000");
    await expect(site.locator('input[name="zoho-exp"][value="0-3"]')).toBeChecked();
    await expect(site.locator("#react-checkbox")).toBeChecked();
    await expect(site.locator("#ng-firstname")).toHaveValue("Asha");
    await expect(site.locator("#aria-ro-email")).toHaveValue("");
    await expect(site.locator("#inert-lastname")).toHaveValue("");

    const fw = await site.evaluate(() => (window as unknown as { frameworkLog: Record<string, unknown> }).frameworkLog);
    expect(fw).toEqual({ checkboxClicked: true, ngInput: true, ngBlur: true });
  } finally {
    await context.close();
  }
});
