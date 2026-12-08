import {test, expect, chromium} from "@playwright/test";
import path from "node:path";
import {existsSync} from "node:fs";
import {readdir} from "node:fs/promises";
import {blankProfile} from "../src/model";

test("learns new manual answers and reuses them without submitting", async () => {
  const extension = path.resolve(process.env.EASYAPPLY_EXTENSION_PATH || "dist");
  const loader = (await readdir(path.join(extension,"assets"))).find(name => name.startsWith("content.ts-loader-") && name.endsWith(".js"))!;
  const context = await chromium.launchPersistentContext(path.resolve(".test-browser-profiles/learning-" + Date.now()), {
    channel:"chromium", executablePath:process.env.APPLYEASE_CHROMIUM ?? (existsSync(".browser/chrome.exe") ? path.resolve(".browser/chrome.exe") : undefined),
    headless:true, ignoreDefaultArgs:["--disable-extensions"], viewport:{width:1100,height:900},
    args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`],
  });
  try {
    const manager = await context.newPage(); await manager.goto("chrome://extensions");
    const card = manager.locator("extensions-item").filter({hasText:"easyApply"}); await expect(card).toBeVisible();
    const id = await card.getAttribute("id");
    const settings = await context.newPage(); await settings.goto(`chrome-extension://${id}/settings.html`);
    const profile = blankProfile("Learning test");
    await settings.evaluate(async profile => { await chrome.storage.local.set({profiles:[profile],activeProfileId:profile.id,"onboarding:v2":{done:true,step:0}}); await chrome.runtime.sendMessage({type:"get-profiles"}); },profile);
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const site = await context.newPage();
    const url = "http://127.0.0.1:4174/test-form.html?learning";
    const activate = async () => worker.evaluate(async ({url,loader}) => {
      const tab = (await chrome.tabs.query({})).find(t => t.url === url)!;
      await chrome.scripting.executeScript({target:{tabId:tab.id!},files:[`assets/${loader}`]});
      for (let attempt = 0; attempt < 30; attempt++) {
        try { if ((await chrome.tabs.sendMessage(tab.id!,{type:"ping"}))?.ready) break; } catch { /* module loader is asynchronous */ }
        await new Promise(resolve => setTimeout(resolve,100));
      }
      const {profiles,activeProfileId} = await chrome.storage.local.get(["profiles","activeProfileId"]);
      const profile = profiles.find((p:{id:string}) => p.id === activeProfileId);
      await chrome.tabs.sendMessage(tab.id!,{type:"detect",profileId:profile.id,values:profile.values,customFieldAnswers:profile.customFieldAnswers});
    },{url,loader});
    // Learn multiple answers as the user leaves fields, without submitting.
    await settings.reload();
    await expect(settings.getByRole("checkbox", {name:"Learn new answers automatically"})).toBeEnabled();
    await settings.getByRole("checkbox", {name:"Learn new answers automatically"}).click();
    await expect(settings.getByRole("checkbox", {name:"Learn new answers automatically"})).toBeChecked();
    await expect(settings.getByRole("checkbox", {name:"Learn new answers automatically"})).toBeEnabled();
    await expect(settings.getByRole("region", {name:"Answer learning"})).toContainText("Learning is on");
    await site.goto(url);
    await activate();
    await site.evaluate(() => {
      document.body.innerHTML = `<form onsubmit="return false">
        <label>Favorite development editor?<input id="learn-editor"></label>
        <label>Preferred collaboration tool?<select id="learn-tool"><option value="">Choose</option><option value="slack-id">Slack</option></select></label>
        <fieldset><legend>Which communication rhythm suits you best?</legend><label><input type="radio" name="rhythm" value="async">Asynchronous updates</label><label><input type="radio" name="rhythm" value="live">Live meetings</label></fieldset>
        <label>What is your API key?<input id="learn-secret"></label>
        <button type="button" id="leave-field">Done</button></form>`;
    });
    await site.locator("#learn-editor").fill("VS Code");
    await site.locator("#learn-tool").focus();
    await site.locator("#learn-tool").press("ArrowDown");
    await site.locator("#learn-tool").press("Tab");
    await site.locator('[name="rhythm"][value="async"]').check();
    await site.locator("#learn-secret").fill("sk-private-secret");
    await site.locator("#leave-field").click();
    const learnedAnswers = () => settings.evaluate(async () => {
      const {"easyapply.answer-library":items = []} = await chrome.storage.local.get("easyapply.answer-library");
      return Object.fromEntries(items.filter((item: {source:string}) => item.source === "learned").map((item: {question:string;answer:string}) => [item.question,item.answer]));
    });
    await expect.poll(learnedAnswers).toEqual({"Favorite development editor?":"VS Code", "Preferred collaboration tool?":"Slack", "Which communication rhythm suits you best?":"Asynchronous updates"});
    const learnedKinds = () => settings.evaluate(async () => {
      const {"easyapply.answer-library":items = []} = await chrome.storage.local.get("easyapply.answer-library");
      return Object.fromEntries(items.filter((item: {source:string}) => item.source === "learned").map((item: {question:string;fieldType:string}) => [item.question,item.fieldType]));
    });
    await expect.poll(learnedKinds).toEqual({"Favorite development editor?":"text", "Preferred collaboration tool?":"select", "Which communication rhythm suits you best?":"radio"});
    await expect(settings.getByRole("region", {name:"Answer learning"})).toContainText("3 learned Answer Library entries");
    // A changed answer requires review, even in automatic learning mode.
    await site.locator("#learn-editor").fill("Vim");
    await site.locator("#leave-field").click();
    const memory = site.locator("#easyapply-memory-host");
    await expect(memory).toContainText("Vim");
    expect((await learnedAnswers())["Favorite development editor?"]).toBe("VS Code");
    await memory.getByRole("button",{name:"Dismiss",exact:true}).click();
    // Matching questions reuse saved text and visible dropdown labels on a later page.
    await site.reload();
    await activate();
    await site.evaluate(() => { document.body.innerHTML = `<label>Favorite development editor?<input id="learn-again"></label>
      <label>Preferred collaboration tool?<select id="tool-again"><option value="">Choose</option><option value="different-id">Slack</option></select></label>
      <fieldset><legend>Which communication rhythm suits you best?</legend><label><input type="radio" name="rhythm-again" value="async-id">Asynchronous updates</label><label><input type="radio" name="rhythm-again" value="live-id">Live meetings</label></fieldset>`; });
    const learnedAutofill = settings.getByRole("checkbox", {name:/Preselect high-confidence verified learned answers/});
    await expect(learnedAutofill).not.toBeChecked();
    const learnedFill = await worker.evaluate(async url => {
      const tab = (await chrome.tabs.query({})).find(t => t.url === url)!;
      const {profiles,activeProfileId,"easyapply.answer-library":answerLibrary = []} = await chrome.storage.local.get(["profiles","activeProfileId","easyapply.answer-library"]);
      const profile = profiles.find((p:{id:string}) => p.id === activeProfileId);
      const scan = await chrome.tabs.sendMessage(tab.id!, {type:"detect",profileId:profile.id,values:profile.values,answerLibrary});
      const matches = scan.matches.map((match: {answerSuggestions?:{id:string;answer:string;value?:string}[];selected:boolean;value:string;answerId?:string}) => {
        const suggestion = match.answerSuggestions?.[0];
        return suggestion ? {...match,selected:true,value:suggestion.value ?? suggestion.answer,answerId:suggestion.id} : match;
      });
      return chrome.tabs.sendMessage(tab.id!, {type:"fill",scanId:scan.scanId,matches,confirmSensitive:false});
    }, url);
    expect(learnedFill.filled, JSON.stringify(learnedFill)).toBe(3);
    await expect(site.locator("#learn-again")).toHaveValue("VS Code");
    await expect(site.locator("#tool-again")).toHaveValue("different-id");
    await expect(site.locator('[name="rhythm-again"][value="async-id"]')).toBeChecked();
    await learnedAutofill.check();
    await expect(learnedAutofill).toBeChecked();
    await expect(site.locator("#learn-again")).toHaveValue("VS Code");
    await expect(site.locator("#tool-again")).toHaveValue("different-id");
    await expect(site.locator('[name="rhythm-again"][value="async-id"]')).toBeChecked();
    await site.evaluate(() => { document.body.innerHTML = '<label>Preferred collaboration tool?<input id="wrong-kind"></label>'; });
    const wrongKind = await worker.evaluate(async url => {
      const tab = (await chrome.tabs.query({})).find(t => t.url === url)!;
      const {profiles,activeProfileId,"easyapply.answer-library":answerLibrary = []} = await chrome.storage.local.get(["profiles","activeProfileId","easyapply.answer-library"]);
      const profile = profiles.find((p:{id:string}) => p.id === activeProfileId);
      const scan = await chrome.tabs.sendMessage(tab.id!, {type:"detect",profileId:profile.id,values:profile.values,answerLibrary});
      return scan.matches.find((match:{label:string}) => match.label === "Preferred collaboration tool?");
    }, url);
    expect(wrongKind?.selected).toBe(false);
    expect(wrongKind?.value).toBe("");
    await settings.getByRole("checkbox", {name:"Learn new answers automatically"}).uncheck();
    await site.evaluate(() => { document.body.innerHTML = '<label>Favorite testing technique?<input id="learn-off"></label><button id="blur-off" type="button">Done</button>'; });
    await site.locator("#learn-off").fill("Integration tests");
    await site.locator("#blur-off").click();
    await expect(memory).toContainText("Integration tests");
    expect((await learnedAnswers())["Favorite testing technique?"]).toBeUndefined();
    await memory.getByRole("button",{name:"Save",exact:true}).click();
    await expect.poll(async () => (await learnedAnswers())["Favorite testing technique?"]).toBe("Integration tests");

    // A manually confirmed edit to a legacy profile-only answer updates both
    // stores, and the next clean scan/fill must use the reviewed value.
    await settings.evaluate(async profileId => {
      const {profiles} = await chrome.storage.local.get("profiles");
      const profile = profiles.find((item:{id:string}) => item.id === profileId);
      profile.customFieldAnswers = {"Favorite code editor?":"Legacy editor"};
      profile.customFieldAnswerKinds = {"Favorite code editor?":"text"};
      await chrome.storage.local.set({profiles});
    },profile.id);
    await site.evaluate(() => { document.body.innerHTML = '<label>Favorite code editor?<input id="legacy-editor"></label><button id="leave-legacy" type="button">Done</button>'; });
    await site.locator("#legacy-editor").fill("Updated editor");
    await site.locator("#leave-legacy").click();
    await expect(memory).toContainText("Updated editor");
    await memory.getByRole("button",{name:"Save",exact:true}).click();
    await expect(memory).toHaveCount(0);
    const legacyState = await settings.evaluate(async profileId => {
      const {profiles,"easyapply.answer-library":items = []} = await chrome.storage.local.get(["profiles","easyapply.answer-library"]);
      return {profile:profiles.find((item:{id:string}) => item.id === profileId),items};
    },profile.id);
    expect(legacyState.profile.customFieldAnswers).toEqual({"Favorite code editor?":"Updated editor"});
    expect(legacyState.items.filter((item:{question:string}) => item.question === "Favorite code editor?")).toHaveLength(1);
    expect(legacyState.items.find((item:{question:string}) => item.question === "Favorite code editor?")?.previousAnswers).toContain("Legacy editor");
    await site.reload();
    await activate();
    await site.evaluate(() => { document.body.innerHTML = '<label>Favorite code editor?<input id="legacy-editor"></label>'; });
    const updatedLegacyFill = await worker.evaluate(async url => {
      const tab = (await chrome.tabs.query({})).find(t => t.url === url)!;
      const {profiles,activeProfileId,"easyapply.answer-library":answerLibrary = []} = await chrome.storage.local.get(["profiles","activeProfileId","easyapply.answer-library"]);
      const profile = profiles.find((item:{id:string}) => item.id === activeProfileId);
      const scan = await chrome.tabs.sendMessage(tab.id!,{type:"detect",profileId:profile.id,values:profile.values,customFieldAnswers:profile.customFieldAnswers,customFieldAnswerKinds:profile.customFieldAnswerKinds,answerLibrary});
      const match = scan.matches.find((item:{label:string;value:string}) => item.label.includes("Favorite code editor?") || item.value === "Updated editor");
      const fill = await chrome.tabs.sendMessage(tab.id!,{type:"fill",scanId:scan.scanId,matches:scan.matches,confirmSensitive:false});
      return {match,fill,labels:scan.matches.map((item:{label:string;value:string;remembered?:boolean}) => ({label:item.label,value:item.value,remembered:item.remembered}))};
    },url);
    expect(updatedLegacyFill.match,JSON.stringify(updatedLegacyFill.labels)).toMatchObject({value:"Updated editor",selected:true,remembered:true});
    expect(updatedLegacyFill.fill.filled).toBe(1);
    await expect(site.locator("#legacy-editor")).toHaveValue("Updated editor");

    // Legacy radio kinds use the same normalized kind during scan and fill.
    await settings.evaluate(async profileId => {
      const {profiles} = await chrome.storage.local.get("profiles");
      const profile = profiles.find((item:{id:string}) => item.id === profileId);
      profile.customFieldAnswers = {"Which communication style do you prefer?":"Live meetings"};
      profile.customFieldAnswerKinds = {"Which communication style do you prefer?":"radio"};
      await chrome.storage.local.set({profiles});
    },profile.id);
    await site.evaluate(() => { document.body.innerHTML = '<fieldset><legend>Which communication style do you prefer?</legend><label><input type="radio" name="legacy-style" value="async">Asynchronous updates</label><label><input type="radio" name="legacy-style" value="live">Live meetings</label></fieldset>'; });
    const legacyRadioFill = await worker.evaluate(async url => {
      const tab = (await chrome.tabs.query({})).find(t => t.url === url)!;
      const {profiles,activeProfileId,"easyapply.answer-library":answerLibrary = []} = await chrome.storage.local.get(["profiles","activeProfileId","easyapply.answer-library"]);
      const profile = profiles.find((item:{id:string}) => item.id === activeProfileId);
      const scan = await chrome.tabs.sendMessage(tab.id!,{type:"detect",profileId:profile.id,values:profile.values,customFieldAnswers:profile.customFieldAnswers,customFieldAnswerKinds:profile.customFieldAnswerKinds,answerLibrary});
      const matches = scan.matches.map((match:{kind:string;remembered?:boolean;value:string;selected:boolean}) => match.kind === "radio" && match.remembered && match.value ? {...match,selected:true} : match);
      const fill = await chrome.tabs.sendMessage(tab.id!,{type:"fill",scanId:scan.scanId,matches,confirmSensitive:false});
      return {matches,fill};
    },url);
    expect(legacyRadioFill.matches.filter((match:{remembered?:boolean;kind:string}) => match.kind === "radio" && match.remembered)).toHaveLength(1);
    expect(legacyRadioFill.matches.some((match:{remembered?:boolean;kind:string;selected:boolean}) => match.kind === "radio" && match.remembered && match.selected)).toBe(true);
    expect(legacyRadioFill.fill.filled).toBe(1);
    await expect(site.locator('[name="legacy-style"][value="live"]')).toBeChecked();
  } catch (error) { for (const page of context.pages()) if (page.url().includes("settings.html")) { console.error(await page.locator(".learning-settings").allTextContents()); await page.screenshot({path:"test-results/learning-failure.png"}); } throw error;
  } finally { await context.close(); }
});
