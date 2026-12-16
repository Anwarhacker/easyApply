import { test, expect, chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { blankProfile, type Match } from "../src/model";

test("benchmarks detection, repeated scans, filling, dynamic DOM mutations, and memory across 20 to 500 controls", async () => {
  const extension = path.resolve(process.env.EASYAPPLY_EXTENSION_PATH || "dist");
  const loader = (await readdir(path.join(extension, "assets"))).find((f) => f.startsWith("content.ts-loader-") && f.endsWith(".js"))!;
  const profileDir = await mkdtemp(path.resolve(".test-browser-profiles/perf-"));
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    executablePath: process.env.APPLYEASE_CHROMIUM ?? (existsSync(".browser/chrome.exe") ? path.resolve(".browser/chrome.exe") : undefined),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    viewport: { width: 1200, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });

  try {
    context.setDefaultTimeout(20000);
    const manager = await context.newPage();
    await manager.goto("chrome://extensions");
    const id = await manager.locator("extensions-item").filter({ hasText: "easyApply" }).getAttribute("id");
    expect(id).toBeTruthy();

    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${id}/settings.html`);
    const profile = blankProfile("Benchmark");
    profile.values.fullName = "Asha Rao";
    profile.values.email = "asha@example.invalid";
    profile.values.city = "Bengaluru";
    profile.values.mobile = "9876543210";

    const site = await context.newPage();
    const url = "http://127.0.0.1:4174/test-form.html?perf";
    await site.goto(url);

    const tabId = await settings.evaluate(async ({ url, loader }) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === url)!;
      await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: [`assets/${loader}`] });
      return tab.id!;
    }, { url, loader });
    await expect.poll(() => settings.evaluate(async (id) => {
      try { return (await chrome.tabs.sendMessage(id, { type: "ping" }))?.ready; } catch { return false; }
    }, tabId)).toBe(true);

    const results: Array<{
      controls: number;
      domNodes: number;
      detected: number;
      truncated?: number;
      initialDetectMs: number;
      repeatDetectMs: number;
      fillMs: number;
      filled: number;
      heapMB: number | null;
    }> = [];

    for (const count of [20, 100, 300, 500]) {
      const domNodes = await site.evaluate((n) => {
        const labels = ["Full name", "Email", "City", "Phone", "Custom Question"];
        const parts: string[] = ['<form onsubmit="return false">'];
        for (let i = 0; i < n; i++) {
          const lbl = i < 4 ? labels[i] : `${labels[4]} ${i + 1}`;
          parts.push(`<div class="row"><div class="wrap"><span><label for="f-${i}">${lbl}</label></span></div><div><input id="f-${i}" type="text" /></div></div>`);
        }
        parts.push("</form>");
        document.body.innerHTML = parts.join("");
        return document.querySelectorAll("*").length;
      }, count);

      const t0 = performance.now();
      const first = await settings.evaluate(async ({ tabId, profile }) =>
        await chrome.tabs.sendMessage(tabId, { type: "detect", profileId: profile.id, values: profile.values }) as {
          matches: Match[];
          scanId: string;
          truncated?: number;
        },
      { tabId, profile });
      const initialDetectMs = Math.round((performance.now() - t0) * 10) / 10;

      const t1 = performance.now();
      const second = await settings.evaluate(async ({ tabId, profile }) =>
        await chrome.tabs.sendMessage(tabId, { type: "detect", profileId: profile.id, values: profile.values }) as {
          matches: Match[];
          scanId: string;
          truncated?: number;
        },
      { tabId, profile });
      const repeatDetectMs = Math.round((performance.now() - t1) * 10) / 10;

      const selected = second.matches.filter((m) => m.selected && !m.blocked);
      const t2 = performance.now();
      const fillRes = await settings.evaluate(async ({ tabId, scanId, selected }) =>
        await chrome.tabs.sendMessage(tabId, { type: "fill", scanId, confirmSensitive: false, matches: selected }) as { filled: number },
      { tabId, scanId: second.scanId, selected });
      const fillMs = Math.round((performance.now() - t2) * 10) / 10;

      const heapMB = await site.evaluate(() => {
        const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        return mem ? Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 100) / 100 : null;
      });

      results.push({
        controls: count,
        domNodes,
        detected: first.matches.length,
        truncated: first.truncated,
        initialDetectMs,
        repeatDetectMs,
        fillMs,
        filled: fillRes.filled,
        heapMB,
      });

      expect(first.matches.length).toBe(Math.min(count, 300));
      expect(first.truncated ?? 0).toBe(Math.max(0, count - 300));
      expect(initialDetectMs).toBeLessThan(1500);
      expect(repeatDetectMs).toBeLessThan(1500);
    }

    // Dynamic DOM mutation stress test (50Hz DOM churn during detect)
    const dynResult = await (async () => {
      await site.evaluate(() => {
        const form = document.querySelector("form")!;
        const host = document.createElement("div");
        host.id = "churn";
        form.append(host);
        let tick = 0;
        (window as unknown as { churnTimer: ReturnType<typeof setInterval> }).churnTimer = setInterval(() => {
          tick++;
          host.innerHTML = `<span data-tick="${tick}">Status ${tick}</span>`;
        }, 20);
      });
      const start = performance.now();
      const scan = await settings.evaluate(async ({ tabId, profile }) =>
        await chrome.tabs.sendMessage(tabId, { type: "detect", profileId: profile.id, values: profile.values }) as { matches: Match[] },
      { tabId, profile });
      const elapsedMs = Math.round((performance.now() - start) * 10) / 10;
      await site.evaluate(() => clearInterval((window as unknown as { churnTimer: ReturnType<typeof setInterval> }).churnTimer));
      return { controlsUnderChurn: scan.matches.length, elapsedMs };
    })();

    await mkdir(path.resolve("test-results/performance"), { recursive: true });
    await writeFile(path.resolve("test-results/performance/benchmarks.json"), JSON.stringify({ scales: results, dynamicChurn: dynResult }, null, 2));
    expect(dynResult.elapsedMs).toBeLessThan(1500);
  } finally {
    await context.close();
  }
});
