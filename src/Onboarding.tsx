import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { InfoButton } from "./InfoButton";

const KEY = "onboarding:v2";
const progressSchema = z.object({ done: z.boolean(), step: z.number().int().min(0).max(7) });
const steps = [
  { title: "Meet your smarter job application assistant", subtitle: "Welcome to easyApply", text: "Reuse your application information and complete supported forms more efficiently, while staying in control of every answer.", bullets: ["Review before filling", "Your application is never submitted automatically"] },
  { title: "Set up your profile", subtitle: "Step 1 · Your details", text: "Create or select a job profile with reusable personal, education, and work details. Check each value for accuracy before using it.", bullets: ["Create different profiles for different roles", "PAN and Aadhaar belong only in the separate encrypted identity vault"], destination: "profiles" },
  { title: "Build your Answer Library", subtitle: "Step 2 · Reusable answers", text: "Add, search, organize, edit, and remove answers to recurring application questions. Suggestions are reviewed before you choose to use them.", bullets: ["Saved suggestions are not filled without your selection", "Profile remembered answers are a separate exact-question feature"], destination: "answers" },
  { title: "Detect and review fields", subtitle: "Step 3 · Supported controls", text: "Scan a page to find supported visible form controls. easyApply compares their labels with your profile and saved answers.", bullets: ["Low-confidence matches start unchecked", "Unknown fields and unsupported embedded controls may need manual entry"] },
  { title: "Fill an application", subtitle: "Step 4 · You stay in control", text: "Open an application, scan its fields, choose a profile, review proposed answers, then fill and verify important values. Complete anything remaining yourself.", bullets: ["Existing field values are skipped by default", "Filling never submits the application"] },
  { title: "Track your applications", subtitle: "Step 5 · Keep a record", text: "Review application records, update statuses, and manage follow-up dates in Settings. Supported submission detection can create a record, but does not confirm an employer received it.", bullets: ["Verify employer confirmation yourself", "Follow-up dates are records, not notifications"], destination: "tracker" },
  { title: "Back up your data", subtitle: "Step 6 · Export and restore", text: "Choose data categories to export as JSON. Imports are validated and previewed before you merge or replace supported data.", bullets: ["Keep backup files somewhere secure", "Encrypted identity and saved account passwords are not included"], destination: "backup" },
  { title: "You're ready to get started!", subtitle: "Your workflow, at a glance", text: "Reuse your profile. Choose saved answers. Review autofill results. Keep your data under control. Always review and submit applications yourself.", bullets: ["Your regular profile data is stored locally, without encryption", "Optional AI shares selected career context with Groq only when enabled and requested"] },
] as const;

export function Onboarding({ ready, hasProfile, onCreate }: { ready: boolean; hasProfile: boolean; onCreate: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false), [step, setStep] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const modal = useRef<HTMLDialogElement>(null), trigger = useRef<HTMLButtonElement>(null), heading = useRef<HTMLHeadingElement>(null), saving = useRef(false);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void chrome.storage.local.get(KEY).then(data => {
      const progress = progressSchema.safeParse(data[KEY]);
      if (cancelled || (progress.success && progress.data.done)) return;
      setStep(progress.success ? progress.data.step : 0); setOpen(true);
    }).catch(() => { if (!cancelled) setError("Could not load tour progress. You can still start the Quick Tour."); });
    return () => { cancelled = true; };
  }, [ready]);
  useEffect(() => {
    const start = () => { setStep(0); setError(""); setOpen(true); };
    window.addEventListener("easyapply:open-tour", start);
    return () => window.removeEventListener("easyapply:open-tour", start);
  }, []);
  useEffect(() => {
    const el = modal.current;
    if (open) { if (el && !el.open) el.showModal(); heading.current?.focus(); }
    else if (el?.open) el.close();
    return () => { if (el?.open) el.close(); };
  }, [open]);
  useEffect(() => { if (open) { heading.current?.focus(); modal.current?.scrollTo(0, 0); } }, [step, open]);
  useEffect(() => {
    if (!open) return;
    const handle = (event: KeyboardEvent) => { if (event.key === "ArrowRight" && step < steps.length - 1) void move(step + 1); else if (event.key === "ArrowLeft" && step > 0) void move(step - 1); };
    window.addEventListener("keydown", handle); return () => window.removeEventListener("keydown", handle);
  }, [open, step]);
  async function move(next: number, done = false): Promise<boolean> {
    if (saving.current) return false;
    saving.current = true; setBusy(true); setError("");
    try {
      await chrome.storage.local.set({ [KEY]: { done, step: next } });
      if (done) { setOpen(false); trigger.current?.focus(); } else setStep(next);
      return true;
    } catch { setError("Could not save your tour progress. Please try again."); }
    finally { saving.current = false; setBusy(false); }
    return false;
  }
  const current = steps[step];
  async function finish() { await move(step, true); }
  async function openProfiles() { if (await move(step, true)) await onCreate(); }
  async function openAnswers() { if (await move(step, true)) await chrome.tabs.create({ url: chrome.runtime.getURL("settings.html?tab=answers") }); }
  return <>
    <div className="tour-launch"><div className="help-inline"><button ref={trigger} disabled={!ready} type="button" className="tour-launch-btn" onClick={() => { setStep(0); setError(""); setOpen(true); }}>Quick Tour</button><InfoButton label="Quick Tour" content="Restart the guided overview at any time. Your tour progress is saved, and completing or skipping it prevents automatic reopening." /></div><span>Take a guided look at the easyApply workflow</span></div>
    {!open && error && <p role="alert">{error}</p>}
    {open && <dialog ref={modal} className="saved-dialog tour-dialog" aria-label="Welcome to easyApply Quick Tour" aria-describedby="tour-description" onCancel={event => { event.preventDefault(); if (!busy) void finish(); }}>
      <div className="saved-header"><span className="eyebrow">EASYAPPLY QUICK TOUR</span><button type="button" className="tour-skip-btn" disabled={busy} onClick={() => void finish()}>Skip for now <span aria-hidden="true">×</span></button></div>
      <div className="tour-progress-track" role="progressbar" aria-label="Tour progress" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={step + 1}><span style={{ width: `${((step + 1) / steps.length) * 100}%` }} /></div>
      <div className="tour-step-count">{step + 1} of {steps.length} <span>About 60 seconds</span></div>
      <span className="tour-subtitle">{current.subtitle}</span>
      <h2 id="tour-heading" ref={heading} tabIndex={-1}>{current.title}</h2><p id="tour-description">{current.text}</p>
      {step === 1 && <div className="tour-preview" aria-label="Example profile preview"><span>PROFILE PREVIEW</span><strong>Product Designer</strong><div><span>Name</span><b>Jordan Lee</b></div><div><span>Experience</span><b>UX design · 3 years</b></div></div>}
      {step === 2 && <div className="tour-preview" aria-label="Example saved answer preview"><span>ANSWER LIBRARY PREVIEW</span><strong>Why are you interested in this role?</strong><p>I enjoy turning complex workflows into clear, useful experiences.</p><small>Example only · Review suggestions before using them</small></div>}
      {step === 3 && <div className="tour-preview tour-detection-preview" aria-label="Example field review preview"><span>FIELD REVIEW PREVIEW</span><div><b>Full name</b><em>Profile match · Review</em></div><div><b>Work authorization</b><em>Check answer · Manual review</em></div></div>}
      {step === 5 && <div className="tour-preview" aria-label="Example application tracker preview"><span>TRACKER PREVIEW · EXAMPLE</span><div><b>Northstar Studio · Product Designer</b><em>Interview · Follow-up date is your record</em></div></div>}
      {step === 6 && <div className="tour-preview tour-backup-preview" aria-label="Backup category examples"><span>JSON BACKUP</span><b>Choose categories · Validate file · Preview changes · Merge or replace</b></div>}
      {step === 4 && <ol className="tour-workflow"><li>Open a supported job application</li><li>Scan fields and choose a profile</li><li>Review answers, fill, and verify</li></ol>}
      <ul className="tour-example">{current.bullets.map(item => <li key={item}><span aria-hidden="true" className="tour-check">✓</span><span>{item}</span></li>)}</ul>
      {error && <p role="alert" className="notice error">{error}</p>}{busy && <p role="status">Saving progress…</p>}
      <div className="tour-navigation"><button type="button" className="tour-btn tour-btn-secondary" disabled={busy || step === 0} onClick={() => void move(step - 1)}>← Back</button>
        <div className="tour-dots" aria-label="Tour steps">{steps.map((item, index) => <button key={item.title} type="button" aria-label={`Go to step ${index + 1}: ${item.title}`} aria-current={step === index ? "step" : undefined} className={`tour-dot ${step === index ? "active" : ""}`} disabled={busy} onClick={() => void move(index)} />)}</div>
        <button type="button" aria-label={step === 0 ? "Next: Start Tour" : undefined} className="tour-btn tour-btn-primary" disabled={busy} onClick={() => { if (step < steps.length - 1) void move(step + 1); else void finish(); }}>{step === steps.length - 1 ? "Finish tour" : step === 0 ? "Start Tour →" : "Continue →"}</button></div>
      {step === steps.length - 1 && <div className="tour-destinations"><button type="button" onClick={() => void openProfiles()}>{hasProfile ? "Open Profiles" : "Create a Profile"}</button><button type="button" onClick={() => void openAnswers()}>Open Answer Library</button></div>}
      <p className="tour-footer-hint">Use ← and → to move between steps · Restart anytime from Quick Tour</p>
    </dialog>}
  </>;
}
