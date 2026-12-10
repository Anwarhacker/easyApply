# easyApply engineering audit

**Reviewed:** December 10, 2026  
**Scope:** Manifest V3 configuration, source architecture, field detection and filling, runtime messaging, storage and recovery, AI and vault boundaries, backups, dependencies, local browser workflows, and public compatibility checks.

## Assessment

easyApply is a substantial, locally oriented Chrome extension with clear separation between extension UI, service worker, page content script, domain helpers, and storage. It validates important data at storage boundaries, uses user-activated page access, preserves existing form values, expires fill previews, keeps sensitive identity in a separate encrypted vault, and does not submit applications. Its strongest evidence is the local test suite and browser fixtures. Live checks remain scans only and do not establish that employer forms accept values.

This review inspected the architecture-critical paths and security-sensitive operations across the 185-file repository inventory. It is not a formal penetration test, and static assets and every component were not individually audited line by line.

## Findings fixed in this review

- Updated the production Zod dependency from 4.6.0 to 4.6.7, fixing the high-severity memory-exhaustion advisory GHSA-mrhx-c7xc-m3w5. No production vulnerabilities remain in `npm audit --omit=dev`.
- Updated compatible development dependencies with `npm audit fix`. This removed the critical Windows `cross-spawn` advisory and the Vite, Vitest, ESLint, and TypeScript ESLint findings.
- Tightened tracker `appliedDate` validation to require a real ISO calendar date, matching the existing follow-up date handling.
- Hardened tracker CSV export to quote cells and prefix spreadsheet-formula-like values, including values preceded by whitespace or line breaks. The CSV includes all tracker fields; the privacy policy now says so.
- Added and restored regression coverage for a separate preferred-name value, old-profile migration, legal-name signal priority, CSV quoting/formula defense, and invalid calendar dates. Updated the Quick Fill browser scenario to distinguish preferred and legal first names.
- Fixed the read-only live-site harness to handle the production manifest's intentionally absent `host_permissions` array.
- Added architecture documentation and refreshed the privacy and live compatibility documentation with observed evidence and limits.

## Security and privacy

- Production permissions remain `storage`, `activeTab`, `scripting`, and `contextMenus`; production has no permanent site host access. Groq access remains optional.
- `npm audit --omit=dev`: **0 vulnerabilities**. Full `npm audit`: **4 moderate** transitive findings in `@crxjs/vite-plugin → node-html-parser → css-select → css-what`. npm only offers an automated resolution by downgrading CRXJS to 2.3.0 across a major version. That unverified downgrade was not applied. The advisories are development/build dependencies, not production dependencies.
- Static inspection found page-injected `innerHTML` uses only fixed markup; form/page strings are set through text/value APIs. No console logging of profile data was found in application source.
- Ordinary profile and tracker data remain unencrypted local data, as disclosed in the privacy policy. The identity and account vaults are separately encrypted. This audit did not attempt device compromise or browser-profile extraction.

## Autofill and compatibility

- Matching remains deterministic and conservative. Visible labels outrank implementation names, unsafe or ambiguous matches are excluded, low-confidence proposals remain unselected, and existing values are protected. Fill requests revalidate the page URL, token expiry, field identity, value, enabled/read-only state, and control type before writing. Resulting values are checked after framework/blur processing.
- Unit tests cover recognized fields, safety exclusions, select/radio handling, changed fields, profile isolation, backup recovery, and no-submit paths. The local Chromium workflows verify representative native and custom controls.
- December 10 public checks were read-only. Ashby recognized `Preferred Name (if applicable)` as `preferredName`. Lever and Zoho forms scanned. The old Greenhouse job URL redirected to a listing page, SmartRecruiters exposed no main-document form controls, Workday's Apply control was unavailable to the harness, and LinkedIn returned an authentication wall. No live values were filled. See [COMPATIBILITY.md](COMPATIBILITY.md).
- Zoho's nested custom controls yielded 44 detected entries from 27 visible native controls, including repeated labels. Local custom-control behavior is covered, but this public-page duplication needs a targeted fixture before claiming the Zoho preview is clean.
- Authenticated Workday and LinkedIn, employer-side acceptance, and full application workflows on real sites remain unverified. No CAPTCHA, login, upload, or submission was attempted.

## Performance

- The December production build completed in **57.53 seconds**; Tailwind's build transform accounted for **55.9 seconds** of instrumented callback time. Production output was 27 files / 3.39 MB; the main JS bundle was 446.13 kB (136.85 kB gzip), and the PDF worker is a separate 2.23 MB asset.
- No before/after benchmark was available, and runtime scanning on large forms was not measured. The current evidence does not support a runtime performance claim.

## Verification

- Unit tests: **972 passed across 41 files**.
- Browser E2E: **22 passed** in the full run.
- ESLint: passed.
- TypeScript: `npx tsc --noEmit` passed.
- Production build: passed.
- Release check: passed; 27 files / 3.39 MB, no testing host permissions or development hooks.
- `git diff --check`: passed.

## Remaining risks and release status

- Backup import rollback spans Chrome storage and IndexedDB but is not globally serialized against every write from another extension window. Concurrent edits during a multi-category import could race with snapshot verification or rollback. A cross-subsystem transaction strategy needs design and regression coverage.
- The remaining four moderate build-tool advisories need a compatible upstream/validated parser fix.
- Large-page scan performance and authenticated/live fill workflows still need measurement and authorized manual verification.
- **Not ready for Chrome Web Store submission yet.** The release checklist still requires a hosted privacy-policy URL, verified support contact, current store images, dashboard disclosures, live AI checks if advertised, and remaining manual compatibility checks. No version was changed and no package was submitted.

## Evidence-based scorecard

| Area | Rating | Evidence and limit |
| --- | ---: | --- |
| Architecture | 8/10 | Clear runtime/domain boundaries; import serialization risk remains. |
| Code quality and type safety | 8/10 | Strict TypeScript and lint pass; not every component was reviewed line by line. |
| Field detection | 7/10 | Deterministic aliases, confidence/evidence, conservative guards; custom-control duplicates remain. |
| Autofill reliability | 8/10 | 22 local browser workflows passed; live employer acceptance is unverified. |
| Website compatibility | 4/10 | Public scans only; restricted/authenticated flows and live filling are unverified. |
| Security and privacy | 8/10 | Minimum permissions, separate vaults, production audit clean; four moderate dev-tool advisories remain. |
| Answer Library | 8/10 | Validated, profile-aware, reviewed learning with matching and backups; semantic matching remains heuristic. |
| AI accuracy | 7/10 | Strict schemas, claim constraints, explicit consent, response checks; live Groq quality was not tested. |
| Storage reliability | 7/10 | Validation, concurrent edit checks, verified rollback; imports are not globally serialized. |
| UX and accessibility | 8/10 | Accessible local flows and review affordances covered by E2E; not a full assistive-technology audit. |
| Performance | 6/10 | Bundle/build measured; large-form runtime performance not measured. |
| Testing | 9/10 | 972 unit tests and 22 E2E pass; no authenticated live application acceptance. |
| Documentation | 8/10 | Architecture, privacy, compatibility, and release notes refreshed; release prerequisites remain. |
| Release readiness | 6/10 | Internal build/artifact checks pass; publisher-owned requirements remain outstanding. |

**Overall: 7.5/10.** This is an evidence-based engineering snapshot, not a 10/10 certification or a security guarantee.
