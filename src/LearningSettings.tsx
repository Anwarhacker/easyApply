import { useEffect, useState } from "react";
import { getAnswerLibrary } from "./answer-library";
import { InfoButton } from "./InfoButton";
import { withLock } from "./locks";
export function LearningSettings({profileId, count}: {profileId: string; count: number}) {
  const [enabled, setEnabled] = useState(false), [busy, setBusy] = useState(true), [error, setError] = useState("");
  const [learnedCount, setLearnedCount] = useState(0);
  const [autofill, setAutofill] = useState(false);
  const key = `easyapply.learning:${profileId}`;
  const autofillKey = `easyapply.learned-autofill:${profileId}`;
  useEffect(() => {
    let cancelled = false;
    void chrome.storage.local.get(key).then(data => { if (!cancelled) setEnabled(data[key] === true); })
      .catch(() => { if (!cancelled) setError("Could not load learning preference. Reopen the extension to retry."); })
      .finally(() => { if (!cancelled) setBusy(false); });
    void chrome.storage.local.get(autofillKey).then(data => { if (!cancelled) setAutofill(data[autofillKey] === true); })
      .catch(() => { if (!cancelled) setError("Could not load learned answer autofill preference."); });
    void getAnswerLibrary().then(items => { if (!cancelled) setLearnedCount(items.filter(item => item.source === "learned").length); })
      .catch(() => { if (!cancelled) setError("Could not load learned answers from the Answer Library."); });
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes[key]) setEnabled(changes[key].newValue === true);
      if (area === "local" && changes[autofillKey]) setAutofill(changes[autofillKey].newValue === true);
      if (area === "local" && changes["easyapply.answer-library"]) {
        const rows = changes["easyapply.answer-library"].newValue;
        if (Array.isArray(rows)) setLearnedCount(rows.filter((row): row is {source?:unknown} => !!row && typeof row === "object" && (row as {source?:unknown}).source === "learned").length);
      }
    };
    chrome.storage.onChanged.addListener(changed);
    return () => { cancelled = true; chrome.storage.onChanged.removeListener(changed); };
  }, [key, autofillKey]);
  return <section className="learning-settings" aria-label="Answer learning">
    <div className="help-inline"><label><input type="checkbox" checked={enabled} disabled={busy} onChange={async event => {
      const next = event.target.checked; const previous = enabled; setEnabled(next); setBusy(true); setError("");
      try { await withLock("easyapply-field-memory", () => chrome.storage.local.set({[key]:next})); setEnabled(next); }
      catch { setEnabled(previous); setError("Could not save learning preference. Please retry."); }
      finally { setBusy(false); }
    }} /> Learn new answers automatically</label><InfoButton label="Automatic answer learning" content="When enabled, new ordinary answers can be saved to the Answer Library after you answer a supported question and leave the field. With this off, easyApply asks before saving." /></div>
    <div className="help-inline"><label><input type="checkbox" checked={autofill} disabled={busy} onChange={async event => {
      const next = event.target.checked; const previous = autofill; setAutofill(next); setBusy(true); setError("");
      try { await withLock("easyapply-field-memory", () => chrome.storage.local.set({[autofillKey]:next})); setAutofill(next); }
      catch { setAutofill(previous); setError("Could not save the automatic use preference. Please retry."); }
      finally { setBusy(false); }
    }} /> Preselect high-confidence verified learned answers (review before filling)</label><InfoButton label="Preselect verified learned answers" content="When enabled, only a high-confidence verified learned answer with a clear lead over other suggestions starts selected. Review it before filling." /></div>
    <p>{enabled ? "Learning is on for this profile." : "Learning asks before saving."} {learnedCount} learned Answer Library entries; {count} older profile-specific answers remain available.</p>
    <p>Activate easyApply on an application page, answer a new ordinary question, then leave the field. Text, numbers, native dropdowns and radio groups are supported. New answers are saved in the Answer Library; changes require review. Passwords, identity, consent and sensitive questions are excluded.</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
