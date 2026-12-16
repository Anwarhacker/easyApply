# Recruitment-site compatibility checks

Last live scan: December 16, 2026. Method: isolated Chromium with the built easyApply extension, no personal browser profile, no credentials, no uploads, no filled live fields, and no submissions. Synthetic values were passed only to the scanner's in-memory preview. Results describe the public pages as they appeared on that date; earlier scans are not current compatibility evidence.

The read-only harness is scripts/check-live-sites.mjs. It creates a disposable extension copy under .test-browser-profiles with host access limited to the listed test sites. It never changes dist or the production manifest. Evidence is written to test-results/compatibility/results.json and local screenshots. Run after npm run build, with network access available:

```sh
node scripts/check-live-sites.mjs
```

## Coverage and findings

| Platform | Read-only scan result (2026-12-16) | Observed controls and recognized fields | Status and limits |
| --- | --- | --- | --- |
| Greenhouse | Target job redirected to company listing (`?error=true`); 4 listing controls, 0 recognized fields | Search and three listing selects | Public application form unavailable at that URL; live Greenhouse form needs a live posting URL. Local React-Select portal fixtures (`e2e/selection-engine-v2.spec.ts`, `e2e/dropdown-accuracy.spec.ts`) cover fill/rejection behavior. |
| Lever | 27 visible, 26 detected, 10 recognized (screenshot timed out waiting on fonts after scan completed) | Text/email/tel/select/checkbox; full name, email, mobile, currentLocation, linkedin, portfolio, github, gender, veteran, disability | Public form scanned; custom location and frame workflows remain unverified live. Synthetic Lever + Vue `v-select` + dynamic field fixture passes (`e2e/ats-compatibility.spec.ts`). |
| Ashby | 14 visible, 13 detected, 4 recognized | Text/email/tel/select; legal name, preferred name, email, mobile | Public application page scanned (`Preferred Name (if applicable)` maps to `preferredName`). No fill performed live. Synthetic Ashby fixture passes (`e2e/ats-compatibility.spec.ts`). |
| Zoho Recruit | 27 visible native controls, **30 detected** (deduplicated from 44), **26 recognized** | Text/lyte-dropdown/radio/checkbox; salutation, first/last name, email, mobile code + number, relocate, experience, current/expected salary, notice period, city, state, postal code, experience radios (`0-3`), technologies | Deduplication verified live after fix: nested `lyteDummyEventContainer` / hidden `lyte-drop-box` entries are eliminated and outer `cx-prop-label` overrides inner `INR`/`value` tokens. Synthetic Zoho fixture (`e2e/zoho-and-controls.spec.ts`) passes fill + safety guards. |
| SmartRecruiters | 0 visible main-document controls; 1 frame | None | Embedded frame application not accessible from main document scan. Synthetic SmartRecruiters Angular `mat-select` + blur fixture passes (`e2e/ats-compatibility.spec.ts`). |
| Workday | HTTP 429 (`Just a moment...`), 0 visible controls, 1 frame | None | Automated request rate-limited; authenticated flow unverified live. Synthetic Shadow DOM Workday dropdown + blur fixture passes (`e2e/ats-compatibility.spec.ts`). |
| LinkedIn | Redirected to authentication wall (`Sign Up | LinkedIn`, HTTP 999); 6 visible controls, 4 detected, 3 recognized | Email, First name, Last name | Easy Apply modal behind login wall; unverified live. Synthetic Easy Apply modal fixture (`e2e/ats-compatibility.spec.ts`) passes fill + phone code pairing + numeric experience + no auto-submit. |

All live counts above are from read-only public DOM scans on 2026-12-16 11:16–11:17 UTC. Local Playwright fixtures verify React, Angular `mat-select`, Vue `v-select`, Shadow DOM, native selects, custom comboboxes, dynamic fields, blur retention, and no-submit safety (`e2e/ats-compatibility.spec.ts`, `e2e/zoho-and-controls.spec.ts`, `e2e/selection-engine-v2.spec.ts`, `e2e/dropdown-accuracy.spec.ts`), whereas authenticated live portals and employer backend acceptance still require authorized manual verification.

An earlier Zoho posting at Cogni View India was closed, so it was replaced by the Coditas posting. Closed postings and access restrictions are not compatibility passes.

These checks establish public DOM detection on four application forms. Full filling, custom-widget acceptance, and multi-step completion on live recruitment systems remain unverified. Passing local tests does not establish that an employer's backend will accept every filled value.

## Remaining manual release checks

Use an authorized test account or employer sandbox for real filling. For each platform, record the exact application URL, browser/extension version, date, observed fields, expected values, actual values, and screenshots containing no real personal information.

1. On a fresh remote page, use the native right-click panel and Quick Fill command before opening the popup. Repeat with a second saved profile and confirm the selected profile survives reopening the extension.
2. Review the popup preview. Verify existing values are unchecked, custom widgets are explained, unknown fields remain manual, and preferred names are not replaced with legal names.
3. Fill permitted test data and confirm the site's own UI retains it after blur, validation, and navigation to the next step. Re-scan each step. Include native dropdowns, radios, checkbox groups, and numeric constraints.
4. Confirm passwords, OTPs, consent, uploads, CAPTCHA, and unapproved identity fields are untouched. Use dummy identity only in an authorized secure test environment.
5. Verify no automatic submission occurs, including after shortcut presses and retrying a failed connection.
6. Complete at least five distinct recruitment-platform workflows before making a broad compatibility claim; prioritize the currently unverified SmartRecruiters, Workday, and LinkedIn flows.

## Public URLs used

- https://job-boards.greenhouse.io/intersystems/jobs/7885747003
- https://jobs.lever.co/leverdemo-8/a7e7fd90-d227-4d97-aa49-afc847672a50/apply
- https://jobs.ashbyhq.com/openai/4070d52e-0263-4cd5-9107-052b4ecc1209/application
- https://coditas.zohorecruit.in/jobs/Careers/31162000034795542/Senior-Net-Developer
- https://jobs.smartrecruiters.com/Experian/744000143860629-software-engineer-i
- https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite
- https://www.linkedin.com/jobs/search/?keywords=software%20engineer

## Retention regression coverage (September 28, 2026)

The local browser regression includes a React-style portalled dropdown cleared
400 ms after blur, plus native select/date fields rejected by delayed focusout
validation. Fill reports check custom dropdowns and supported calendar inputs
alongside native controls after a bounded 750 ms settling window. Native selects,
dates, and checkable controls now emit focusout for framework blur handlers.
Existing multi-step tests cover a user-triggered next-step offer, filling the
new step, validation-only updates, Back, and same-origin navigation.

These checks establish local fixture behavior, not live employer backend
acceptance. Validation later than the settling window and authenticated portal
workflows still require manual verification.
