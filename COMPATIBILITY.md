# Recruitment-site compatibility checks

Last live scan: December 10, 2026. Method: isolated Chromium with the built easyApply extension, no personal browser profile, no credentials, no uploads, no filled live fields, and no submissions. Synthetic values were passed only to the scanner's in-memory preview. Results describe the public pages as they appeared on that date; earlier scans are not current compatibility evidence.

The read-only harness is scripts/check-live-sites.mjs. It creates a disposable extension copy under .test-browser-profiles with host access limited to the listed test sites. It never changes dist or the production manifest. Evidence is written to test-results/compatibility/results.json and local screenshots. Run after npm run build, with network access available:

```sh
node scripts/check-live-sites.mjs
```

## Coverage and findings

| Platform | Read-only scan result (2026-12-10) | Observed controls and recognized fields | Status and limits |
| --- | --- | --- | --- |
| Greenhouse | Target job redirected to the company listing with `?error=true`; 4 listing controls, 0 recognized fields | Search and three listing selects | No application form was available; this job URL needs replacement. No compatibility conclusion for active Greenhouse applications. |
| Lever | 27 visible, 26 detected, 10 recognized | Text/email/tel/select; full name, email, mobile, current location, LinkedIn, portfolio, GitHub, gender, veteran, disability | Public application page scanned. No fill was performed. Custom location, disclosures, and frame workflows remain unverified. |
| Ashby | 14 visible, 13 detected, 4 recognized | Text/email/tel; legal name, preferred name, email, mobile | Public application page scanned. `Preferred Name (if applicable)` maps to its separate `preferredName` value; it remained unselected because the synthetic profile left it blank. No fill was performed. |
| Zoho Recruit | 27 visible, 44 detected, 29 recognized | Text/select; salutation, names, email, mobile, relocation, experience, salary, notice period, city, state, postal code | Public form scanned. Nested custom controls produced repeated preview entries for some labels; custom widget behavior was not exercised. No fill was performed. |
| SmartRecruiters | 0 visible form controls; 1 frame | None | Public page returned successfully, but no eligible main-document controls were available. Application workflow unverified. |
| Workday | Job page returned HTTP 200, but the harness could not find its Apply control within 10 seconds | None | No form scan was completed. Authenticated application steps remain unverified. |
| LinkedIn | Redirected to authentication wall; 2 visible controls, 1 recognized | Email text | No credentials were entered. Easy Apply remains unverified. |

All counts above are from read-only public DOM scans around 2026-12-10 06:10 UTC. They do not verify filling, dynamic steps, dropdown acceptance, or employer backend behavior. Local Chromium tests cover filling; live filling and employer backend acceptance remain unverified.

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
