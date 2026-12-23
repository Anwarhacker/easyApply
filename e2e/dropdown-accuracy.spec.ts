import { test, expect, chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import path from "node:path";

test("custom dropdowns preserve native indices and select only owned, accepted options", async () => {
  const browser = await chromium.launch({ executablePath: process.env.APPLYEASE_CHROMIUM ?? (existsSync(".browser/chrome.exe") ? path.resolve(".browser/chrome.exe") : undefined), headless: true });
  try {
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:4174/test-form.html");
    const result = await page.evaluate(async () => {
      const moduleUrl = "/src/dropdown.ts";
      const { fillCustomDropdown } = await import(moduleUrl);
      document.body.innerHTML = `<div id="native"><select><option disabled selected value="">Select</option><optgroup disabled><option value="bad">Bengaluru</option></optgroup><option value="good">Bengaluru</option></select></div>
        <div id="unknown"><select><option value="">Select</option><option value="x">Java</option></select></div>
        <div id="custom" role="combobox" aria-controls="owned">Select</div>
        <div role="listbox"><div role="option" id="unrelated">Bengaluru</div></div>
        <div id="error">Please select a city</div>`;
      const native = document.querySelector<HTMLElement>("#native")!;
      const nativeOK = await fillCustomDropdown(native, "Bengaluru", "city");
      const selected = native.querySelector("select")!.value;
      const noMatch = await fillCustomDropdown(document.querySelector("#unknown"), "Python");
      let unrelatedClicks = 0;
      document.querySelector("#unrelated")!.addEventListener("click", () => unrelatedClicks++);
      const custom = document.querySelector<HTMLElement>("#custom")!;
      const missing = await fillCustomDropdown(custom, "Bengaluru", "city");
      custom.addEventListener("click", () => {
        setTimeout(() => {
          if (document.getElementById("owned")) return;
          const list = document.createElement("div"); list.id = "owned"; list.setAttribute("role", "listbox");
          list.innerHTML = '<div role="option" aria-disabled="true">Bengaluru</div><div role="option" data-value="BLR" id="right">Bengaluru</div>';
          document.body.append(list);
          list.querySelector("#right")!.addEventListener("click", () => { custom.setAttribute("data-value", "BLR"); custom.textContent = "Bengaluru"; list.remove(); });
        }, 80);
      });
      const accepted = await fillCustomDropdown(custom, "Bengaluru", "city");

      // Mousedown-only trigger, dynamic aria-controls, nested .option-label inside .option-row, Material Icon text, and mousedown-only option
      const mdWrap = document.createElement("div");
      mdWrap.innerHTML = `<div id="md-trigger" role="combobox" aria-expanded="false" style="border:1px solid;padding:4px"><span class="selected-value">Select Notice Period</span><span class="material-icons">expand_more</span></div>`;
      document.body.append(mdWrap);
      const mdTrigger = document.getElementById("md-trigger")!;
      mdTrigger.addEventListener("mousedown", () => {
        if (document.getElementById("md-list")) return;
        const menu = document.createElement("div");
        menu.id = "md-list";
        menu.setAttribute("role", "listbox");
        menu.innerHTML = `<div role="option" class="option-row" data-value="imm"><span class="option-label">Immediate</span></div><div role="option" class="option-row" data-value="1m"><span class="option-label">1 Month</span></div>`;
        document.body.append(menu);
        mdTrigger.setAttribute("aria-controls", "md-list");
        mdTrigger.setAttribute("aria-expanded", "true");
        menu.querySelectorAll<HTMLElement>("[role='option']").forEach((opt) => {
          opt.addEventListener("mousedown", () => {
            mdTrigger.querySelector(".selected-value")!.textContent = opt.textContent!;
            mdTrigger.setAttribute("data-selected-value", opt.getAttribute("data-value")!);
            mdTrigger.setAttribute("aria-expanded", "false");
            menu.remove();
          });
        });
      });
      const mdAccepted = await fillCustomDropdown(mdTrigger, "30 days", "noticePeriod");

      // Mousedown-only option that hides (display:none) rather than unmounting must NOT get a redundant .click()
      const hideWrap = document.createElement("div");
      hideWrap.innerHTML = `<div id="hide-trigger" role="combobox" aria-expanded="false" aria-controls="hide-list" style="border:1px solid;padding:4px">Select work mode</div><div id="hide-list" role="listbox" style="display:none"><div role="option" data-value="Hybrid" id="hide-hybrid">Hybrid</div><div role="option" data-value="Remote" id="hide-remote">Remote</div></div>`;
      document.body.append(hideWrap);
      const hideTrigger = document.getElementById("hide-trigger")!;
      const hideList = document.getElementById("hide-list")!;
      let hideHybridClicks = 0;
      hideTrigger.addEventListener("click", () => { hideTrigger.setAttribute("aria-expanded", "true"); hideList.style.display = "block"; });
      document.getElementById("hide-hybrid")!.addEventListener("mousedown", (e) => {
        e.preventDefault();
        hideTrigger.textContent = "Hybrid";
        hideTrigger.setAttribute("data-selected-value", "Hybrid");
        hideTrigger.setAttribute("aria-expanded", "false");
        hideList.style.display = "none";
      });
      document.getElementById("hide-hybrid")!.addEventListener("click", () => { hideHybridClicks++; });
      const hideAccepted = await fillCustomDropdown(hideTrigger, "Hybrid", "workMode");

      // Ambiguous duplicate enabled options must NEVER be selected
      const ambWrap = document.createElement("div");
      ambWrap.innerHTML = `<div id="amb-trigger" role="combobox" aria-expanded="false" aria-controls="amb-list" style="border:1px solid;padding:4px">Select city</div><div id="amb-list" role="listbox" style="display:none"><div role="option" data-value="BLR-1">Bengaluru</div><div role="option" data-value="BLR-2">Bengaluru</div></div>`;
      document.body.append(ambWrap);
      const ambTrigger = document.getElementById("amb-trigger")!;
      const ambList = document.getElementById("amb-list")!;
      ambTrigger.addEventListener("click", () => { ambTrigger.setAttribute("aria-expanded", "true"); ambList.style.display = "block"; });
      const ambRejected = await fillCustomDropdown(ambTrigger, "Bengaluru", "city");

      // Framework disabled options (data-disabled, .mat-mdc-option-disabled) must be ignored
      const disWrap = document.createElement("div");
      disWrap.innerHTML = `<div id="dis-trigger" role="combobox" aria-expanded="false" aria-controls="dis-list" style="border:1px solid;padding:4px">Select state</div><div id="dis-list" role="listbox" style="display:none"><div role="option" data-disabled="" data-value="KA-bad">Karnataka</div><div role="option" class="mat-mdc-option-disabled" data-value="KA-bad2">Karnataka</div><div role="option" data-value="KA-ok" id="dis-ok">Karnataka</div></div>`;
      document.body.append(disWrap);
      const disTrigger = document.getElementById("dis-trigger")!;
      const disList = document.getElementById("dis-list")!;
      disTrigger.addEventListener("click", () => { disTrigger.setAttribute("aria-expanded", "true"); disList.style.display = "block"; });
      document.getElementById("dis-ok")!.addEventListener("click", () => {
        disTrigger.textContent = "Karnataka";
        disTrigger.setAttribute("data-selected-value", "KA-ok");
        disTrigger.setAttribute("aria-expanded", "false");
        disList.style.display = "none";
      });
      const disAccepted = await fillCustomDropdown(disTrigger, "Karnataka", "state");

      // Existing selection must be preserved
      const preWrap = document.createElement("div");
      preWrap.innerHTML = `<div id="pre-trigger" role="combobox" data-selected-value="Remote" style="border:1px solid;padding:4px">Remote</div>`;
      document.body.append(preWrap);
      const preTrigger = document.getElementById("pre-trigger")!;
      const prePreserved = await fillCustomDropdown(preTrigger, "Hybrid", "workMode");

      // Virtualized/searchable combobox filters async options and restores input on failure
      const vWrap = document.createElement("div");
      vWrap.innerHTML = `<div class="v-select" id="virt-wrap"><input id="virt-input" role="combobox" aria-expanded="false" aria-controls="virt-list" /><div id="virt-list" role="listbox" style="display:none"></div></div>`;
      document.body.append(vWrap);
      const virtWrap = document.getElementById("virt-wrap")!;
      const virtInput = document.getElementById("virt-input") as HTMLInputElement;
      const virtList = document.getElementById("virt-list")!;
      const allCities = ["Delhi", "Mumbai", "Chennai", "Kolkata", "Hyderabad"];
      virtInput.addEventListener("click", () => { virtInput.setAttribute("aria-expanded", "true"); virtList.style.display = "block"; virtList.innerHTML = `<div role="option" data-value="Delhi">Delhi</div>`; });
      virtInput.addEventListener("input", () => {
        const q = virtInput.value.toLowerCase();
        const found = allCities.filter((c) => c.toLowerCase().includes(q));
        virtList.innerHTML = found.map((c) => `<div role="option" data-value="${c}">${c}</div>`).join("");
        virtList.querySelectorAll<HTMLElement>("[role='option']").forEach((opt) => {
          opt.addEventListener("click", () => {
            virtInput.value = opt.textContent!;
            virtWrap.setAttribute("data-selected-value", opt.getAttribute("data-value")!);
            virtInput.setAttribute("aria-expanded", "false");
            virtList.style.display = "none";
          });
        });
      });
      const virtMiss = await fillCustomDropdown(virtWrap, "NonexistentCity", "city");
      const virtRestored = virtInput.value;
      const virtHit = await fillCustomDropdown(virtWrap, "Hyderabad", "city");

      // Read-only combobox with portaled menu attached to document.body
      const roWrap = document.createElement("div");
      roWrap.innerHTML = `<input id="ro-combo" role="combobox" readonly aria-expanded="false" placeholder="Select Work Mode" />`;
      document.body.append(roWrap);
      const roCombo = document.getElementById("ro-combo") as HTMLInputElement;
      roCombo.addEventListener("click", () => {
        if (document.getElementById("ro-portal")) return;
        const portal = document.createElement("div");
        portal.id = "ro-portal";
        portal.setAttribute("role", "listbox");
        portal.innerHTML = `<div role="option" data-value="Hybrid">Hybrid</div><div role="option" data-value="Remote">Remote</div>`;
        document.body.append(portal);
        roCombo.setAttribute("aria-controls", "ro-portal");
        roCombo.setAttribute("aria-expanded", "true");
        portal.querySelectorAll<HTMLElement>("[role='option']").forEach((opt) => {
          opt.addEventListener("click", () => {
            roCombo.value = opt.textContent!;
            roCombo.setAttribute("data-selected-value", opt.getAttribute("data-value")!);
            roCombo.setAttribute("aria-expanded", "false");
            portal.remove();
          });
        });
      });
      const roAccepted = await fillCustomDropdown(roCombo, "Remote", "workMode");

      // Keyboard-only selection fallback when a single owned option ignores pointer/click
      const kbWrap = document.createElement("div");
      kbWrap.innerHTML = `<input id="kb-combo" role="combobox" aria-expanded="false" aria-controls="kb-list" />`;
      document.body.append(kbWrap);
      const kbCombo = document.getElementById("kb-combo") as HTMLInputElement;
      const kbList = document.createElement("div");
      kbList.id = "kb-list";
      kbList.setAttribute("role", "listbox");
      kbList.style.display = "none";
      kbList.innerHTML = `<div role="option" data-value="KA">Karnataka</div>`;
      document.body.append(kbList);
      kbCombo.addEventListener("click", () => {
        kbCombo.setAttribute("aria-expanded", "true");
        kbList.style.display = "block";
      });
      kbCombo.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          kbCombo.value = "Karnataka";
          kbCombo.setAttribute("data-selected-value", "KA");
          kbCombo.setAttribute("aria-expanded", "false");
          kbList.style.display = "none";
        }
      });
      const kbAccepted = await fillCustomDropdown(kbCombo, "Karnataka", "state");

      // Duplicate values with blank labels must be rejected as ambiguous
      const dvWrap = document.createElement("div");
      dvWrap.innerHTML = `<div id="dv-trigger" role="combobox" aria-expanded="false" aria-controls="dv-list">Select</div><div id="dv-list" role="listbox" style="display:none"><div role="option" data-value="DUP"></div><div role="option" data-value="DUP"></div></div>`;
      document.body.append(dvWrap);
      const dvTrigger = document.getElementById("dv-trigger")!;
      const dvList = document.getElementById("dv-list")!;
      dvTrigger.addEventListener("click", () => { dvTrigger.setAttribute("aria-expanded", "true"); dvList.style.display = "block"; });
      const dvRejected = await fillCustomDropdown(dvTrigger, "DUP");

      return {
        nativeOK,
        selected,
        noMatch,
        missing,
        unrelatedClicks,
        accepted,
        mdAccepted,
        mdValue: mdTrigger.getAttribute("data-selected-value"),
        value: custom.getAttribute("data-value"),
        errorVisible: (document.querySelector("#error") as HTMLElement).style.display !== "none",
        hideAccepted,
        hideHybridClicks,
        hideValue: hideTrigger.getAttribute("data-selected-value"),
        ambRejected,
        ambValue: ambTrigger.getAttribute("data-selected-value"),
        disAccepted,
        disValue: disTrigger.getAttribute("data-selected-value"),
        prePreserved,
        preValue: preTrigger.getAttribute("data-selected-value"),
        virtMiss,
        virtRestored,
        virtHit,
        virtValue: virtWrap.getAttribute("data-selected-value"),
        roAccepted,
        roValue: roCombo.getAttribute("data-selected-value"),
        kbAccepted,
        kbValue: kbCombo.getAttribute("data-selected-value"),
        dvRejected,
        dvValue: dvTrigger.getAttribute("data-selected-value"),
      };
    });
    expect(result).toEqual({
      nativeOK: true,
      selected: "good",
      noMatch: false,
      missing: false,
      unrelatedClicks: 0,
      accepted: true,
      mdAccepted: true,
      mdValue: "1m",
      value: "BLR",
      errorVisible: true,
      hideAccepted: true,
      hideHybridClicks: 0,
      hideValue: "Hybrid",
      ambRejected: false,
      ambValue: null,
      disAccepted: true,
      disValue: "KA-ok",
      prePreserved: false,
      preValue: "Remote",
      virtMiss: false,
      virtRestored: "",
      virtHit: true,
      virtValue: "Hyderabad",
      roAccepted: true,
      roValue: "Remote",
      kbAccepted: true,
      kbValue: "KA",
      dvRejected: false,
      dvValue: null,
    });
  } finally { await browser.close(); }
});
