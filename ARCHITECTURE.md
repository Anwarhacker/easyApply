# easyApply architecture

This document describes the current Manifest V3 implementation. It is a guide to the code, not a claim that every recruitment site is compatible.

## Runtime boundaries

| Part | Responsibility | Trust boundary |
| --- | --- | --- |
| `src/main.tsx` and `src/` UI components | Popup and Settings UI, profile editing, scan review, tracker, backups, AI controls | Trusted extension pages; reads and writes extension storage |
| `src/background.ts` | Service worker, user-invoked page activation, extension messages, profile data routing, resume access, AI request routing | Validates extension sender and message schemas; owns privileged Chrome APIs |
| `src/content.ts` | Scans supported visible page controls, creates expiring previews, fills only reviewed values, observes user-triggered multi-step navigation | Runs in the job page; receives only data needed for the requested operation and has no direct access to protected local storage |
| `chrome.storage.local` | Profiles, tracker, answers, preferences and encrypted vault records | Ordinary profile data is not encrypted; access is restricted to trusted extension contexts |
| Extension IndexedDB | Resume files, account-vault encryption key material | Local to the Chrome profile; not a cloud or OS credential vault |
| Groq API | Optional AI draft generation | Used only after key setup, consent, optional host permission, and an explicit generation action |

## Scan and fill flow

1. The user opens the popup or invokes Quick Fill on a regular HTTP/HTTPS page. Production has no permanent host permission; access is user-activated.
2. The UI reads and validates the selected profile, then connects the content script to the active tab.
3. The content script collects labels, ARIA, placeholders, names, IDs, autocomplete, local nearby labels, fieldset legends, and control type. Deterministic aliases and exclusions classify fields. A confidence score and evidence are attached to recognized fields.
4. The scan returns proposed values and an opaque scan token. Populated controls, low-confidence matches, sensitive values, protected eligibility answers, unsupported widgets, and unmatched fields are not silently selected.
5. Filling requires the same page URL, a live unexpired token, a unique still-connected control, unchanged field identity and value, and a still-valid answer. Native/framework events are dispatched and successful values are checked after a bounded settling period.
6. No code path submits the application. The user reviews and submits it themselves.

Preview state is held in the content-script instance and expires after `PREVIEW_TTL`. A page URL change invalidates it. Multi-step monitoring starts only after a trusted user action on a Next/Continue control, is short-lived, stays on the same origin, and offers another scan rather than filling automatically.

## Data and recovery

`src/model.ts`, `src/security.ts`, and domain schemas validate data at storage boundaries. `src/locks.ts` centralizes Web Lock acquisition with an in-process FIFO fallback queue when `navigator.locks` is unavailable (single-context only; `BackupRestore.tsx` warns when cross-context locking is unavailable). `src/storage.ts` tracks incomplete profile-deletion cleanup under `easyapply.pending-profile-cleanups` so failed vault/custom/learning/resume cleanup can be safely retried via `retryPendingProfileCleanups()`. `src/backup.ts` validates versioned imports, computes a locked preview plus SHA-256 `snapshotToken` to detect concurrent edits, applies only included categories, verifies storage writes, and attempts recovery if a write fails. PAN/Aadhaar vault records and saved account credentials are excluded from ordinary backups. Resume file data can be included when the user selects that category.

The backup transaction spans Chrome storage and IndexedDB. `importBackup` and `createBackup` acquire locks in canonical order (`easyapply-backup-import` -> `easyapply-field-memory` -> `easyapply-applications` -> `easyapply-answer-library` -> sorted `easyApply-custom:<id>` -> sorted `easyapply-vault:<id>` -> `easyapply-resumes`), matching single-store callers (`storage.ts`, `answer-library.ts`, `custom-info.ts`, `resume-vault.ts`, `LearningSettings.tsx`, `background.ts`, `main.tsx`) to prevent concurrent writes or deadlocks across extension contexts. Standalone encrypted stores use `account-credentials:v1`, `saved-accounts:v2`, and `easyapply-ai-key`. Because Chrome storage and IndexedDB do not share an OS-level atomic commit primitive, a failed JS/storage operation triggers snapshot rollback and verification (reporting incomplete recovery if rollback fails), while abrupt browser process termination mid-write remains an inherent platform boundary.

## Plaintext vs encrypted storage

| Store / Record | Encryption status | Contents & boundary |
| --- | --- | --- |
| Job profiles (`profiles`), active selection, custom entries (`custom:*`), tracker (`applications`), Answer Library (`easyapply.answer-library`), learning preferences | Plaintext in `chrome.storage.local` | Restricted to `TRUSTED_CONTEXTS`; excluded from cloud sync |
| Resume files (`resumes` in IndexedDB) | Plaintext binary/base64 in extension IndexedDB | Local to Chrome profile; included in optional backups |
| Identity vault (`vault:<profileId>` in `chrome.storage.local`) | **Encrypted** (AES-256-GCM + PBKDF2-SHA256 `310,000` iterations + per-profile AAD) | Stores PAN and Aadhaar only; passphrase never saved; excluded from backups & AI |
| Saved accounts (`easyapply.accounts.vault`) & persistent Groq key (`easyapply.ai.encrypted-key`) | **Encrypted** (AES-256-GCM via non-exportable `CryptoKey` in IndexedDB) | Device-bound decryption without passphrase; excluded from backups & AI |
| Session Groq key (`easyapply.ai.session`) & pending prompts (`chrome.storage.session`) | Plaintext in memory-backed Chrome session storage | Restricted to `TRUSTED_CONTEXTS`; cleared on browser restart or expiry |

## AI request flow

`src/ai-provider.ts` accepts AI actions only from trusted extension pages. Requests use strict schemas, explicit optional API host permission, a single-request guard, a timeout, and response validation. `src/ai.ts` limits question types and profile fact fields and applies basic contact redaction at the request boundary. Resume files, the identity vault, and saved account credentials are not passed as structured facts. Free text can still contain personal information; redaction is not anonymization. AI output remains a draft for user review.

## Useful entry points

- Field aliases, exclusions and normalization: `src/matching.ts`, `src/alternate-labels.ts`
- Signals and confidence evidence: `src/field-signals.ts`, `src/field-detection/`
- Fill compatibility and selection: `src/input-compatibility.ts`, `src/selection-engine.ts`, `src/dropdown.ts`, `src/react-select.ts`, `src/content.ts`
- Trusted page messaging and activation: `src/background.ts`, `src/connection.ts`
- Profiles, tracker and concurrent edits: `src/model.ts`, `src/storage.ts`, `src/application-tracker.ts`
- Backup validation/recovery: `src/backup.ts`, `src/BackupRestore.tsx`
- Privacy and supported-site evidence: `public/privacy.html`, `COMPATIBILITY.md`
- Release permission and artifact checks: `vite.config.ts`, `scripts/check-release.mjs`, `RELEASE-CHECKLIST.md`

## Verification limits

Unit tests and local Chromium fixtures verify deterministic matching, safety gates, storage logic, and selected control behavior. The current live-site evidence is read-only and dated 2026-09-13; authenticated Workday and LinkedIn flows, restricted SmartRecruiters pages, full live fills, and employer-side acceptance are unverified. See `COMPATIBILITY.md` and `RELEASE-CHECKLIST.md` before making a compatibility or publication claim.
