import { useEffect, useMemo, useState, type FormEvent } from "react";
import { answerCategorySchema, answerFieldTypeSchema, deleteAnswer, editAnswer, getAnswerLibrary, saveAnswer, type NewSavedAnswer, type SavedAnswer } from "./answer-library";
import { findDuplicateAnswers } from "./answer-matcher";
import { memoryAnswerSchema } from "./field-memory";
import { InfoButton } from "./InfoButton";

const categories = answerCategorySchema.options;
const blank: NewSavedAnswer = { question: "", answer: "", category: "general", tags: [], roleTypes: [], favorite: false, questionVariants: [], fieldType: "unknown" };
const title = (category: string) => category[0].toUpperCase() + category.slice(1);

export function AnswerLibrary() {
  const [answers, setAnswers] = useState<SavedAnswer[]>([]);
  const [draft, setDraft] = useState<NewSavedAnswer>(blank);
  const [editingId, setEditingId] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [learnedOnly, setLearnedOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);
    try { setAnswers(await getAnswerLibrary()); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load the Answer Library."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);

  const duplicateGroups = useMemo(() => findDuplicateAnswers(answers), [answers]);

  const visible = useMemo(() => answers.filter(item =>
    (category === "all" || item.category === category) && (!favoritesOnly || item.favorite) && (!learnedOnly || item.source === "learned") &&
    `${item.question} ${item.questionVariants.join(" ")} ${item.answer} ${item.tags.join(" ")} ${item.roleTypes.join(" ")}`.toLowerCase().includes(query.trim().toLowerCase())
  ).sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt - a.updatedAt), [answers, category, favoritesOnly, learnedOnly, query]);

  function startEdit(item: SavedAnswer) {
    setDraft({ question: item.question, answer: item.answer, category: item.category, tags: [...item.tags], roleTypes: [...item.roleTypes], favorite: item.favorite, questionVariants: [...item.questionVariants], fieldType: item.fieldType });
    setEditingId(item.id); setError(""); setNotice("");
    document.getElementById("answer-library-editor")?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  function resetEditor() { setDraft(blank); setEditingId(""); setError(""); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const question = draft.question.trim();
    const answer = memoryAnswerSchema.safeParse(draft.answer);
    if (question.length < 3 || question.length > 300 || !answer.success) { setError("Enter a question (3–300 characters) and an ordinary application answer (1–2,000 characters). Sensitive and legal questions are not allowed."); return; }
    const payload: NewSavedAnswer = { ...draft, question, answer: answer.data,
      tags: [...new Set(draft.tags.map(item => item.trim()).filter(Boolean))],
      roleTypes: [...new Set(draft.roleTypes.map(item => item.trim()).filter(Boolean))] };
    setBusy(true); setError(""); setNotice("");
    try {
      if (editingId) await editAnswer(editingId, payload); else await saveAnswer(payload);
      await refresh(); resetEditor(); setNotice(editingId ? "Answer updated." : "Answer saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save this answer."); }
    finally { setBusy(false); }
  }
  async function remove(item: SavedAnswer) {
    if (!window.confirm(`Delete the saved answer “${item.question}”?`)) return;
    setBusy(true); setError(""); setNotice("");
    try { await deleteAnswer(item.id); await refresh(); if (editingId === item.id) resetEditor(); setNotice("Answer deleted."); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete this answer."); }
    finally { setBusy(false); }
  }
  async function toggleFavorite(item: SavedAnswer) {
    setBusy(true); setError("");
    try { const next = await editAnswer(item.id, { favorite: !item.favorite }); setAnswers(next); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update favorite."); }
    finally { setBusy(false); }
  }

  return <section className="answer-library" aria-labelledby="answer-library-title">
    <header><div><h2 id="answer-library-title">Answer Library</h2><p>Save reusable application answers. Suggestions are reviewed before they can be filled into a form.</p></div><span>{answers.length} / 500 saved · {answers.filter(item => item.source === "learned").length} learned</span></header>
    {duplicateGroups.length > 0 && <p role="status">Detected {duplicateGroups.length} duplicate question {duplicateGroups.length === 1 ? "group" : "groups"} with normalized matching text. Review and remove redundant entries.</p>}
    <form id="answer-library-editor" className="answer-library-editor" onSubmit={event => void submit(event)}>
      <h3 className="help-inline">{editingId ? "Edit saved answer" : "Add an answer"}<InfoButton label="Add or edit an answer" content="Save an ordinary application answer for later suggestions. Answers are stored in this Chrome profile, and you review suggestions before using them." /></h3>
      <label>Question<input required minLength={3} maxLength={300} value={draft.question} onChange={event => setDraft({ ...draft, question: event.target.value })} /></label>
      <label>Known question variants (one per line)<textarea maxLength={3000} value={(draft.questionVariants ?? []).join("\n")} onChange={event => setDraft({ ...draft, questionVariants: event.target.value.split("\n").slice(0, 20).map(value => value.trim()).filter(Boolean) })} /></label>
      <label>Answer<textarea required maxLength={2000} value={draft.answer} onChange={event => setDraft({ ...draft, answer: event.target.value })} /></label>
      <div className="answer-library-form-grid">
        <label>Category<select value={draft.category} onChange={event => setDraft({ ...draft, category: answerCategorySchema.parse(event.target.value) })}>{categories.map(value => <option key={value} value={value}>{title(value)}</option>)}</select></label>
        <label>Field type<select value={draft.fieldType ?? "unknown"} onChange={event => setDraft({ ...draft, fieldType: answerFieldTypeSchema.parse(event.target.value) })}>{answerFieldTypeSchema.options.map(value => <option key={value} value={value}>{title(value)}</option>)}</select></label>
        <label>Role types (comma separated)<input maxLength={500} value={draft.roleTypes.join(", ")} onChange={event => setDraft({ ...draft, roleTypes: event.target.value.split(",").slice(0, 20).map(value => value.trim().slice(0, 100)) })} /></label>
      </div>
      <label>Tags (comma separated)<input maxLength={500} value={draft.tags.join(", ")} onChange={event => setDraft({ ...draft, tags: event.target.value.split(",").slice(0, 20).map(value => value.trim().slice(0, 50)) })} /></label>
      <div className="help-inline"><label className="answer-library-favorite"><input type="checkbox" checked={draft.favorite} onChange={event => setDraft({ ...draft, favorite: event.target.checked })} /> Favorite</label><InfoButton label="Favorite answer" content="Mark this answer as a favorite to sort it near the top of your library." /></div>
      <div className="answer-library-actions"><button type="submit" className="primary" disabled={busy}>{busy ? "Saving…" : editingId ? "Save changes" : "Save answer"}</button>{editingId && <button type="button" disabled={busy} onClick={resetEditor}>Cancel edit</button>}</div>
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    </form>
    <div className="answer-library-browse">
      <div className="help-inline"><label>Search answers<input type="search" placeholder="Find a question, answer, role, or tag" value={query} onChange={event => setQuery(event.target.value)} /></label><InfoButton label="Search answers" content="Search questions, answers, role types, and tags. Combine search with the filters to narrow the list." /></div>
      <div className="answer-library-filters"><div className="help-inline"><label>Category<select value={category} onChange={event => setCategory(event.target.value)}><option value="all">All categories</option>{categories.map(value => <option key={value} value={value}>{title(value)}</option>)}</select></label><InfoButton label="Answer category filter" content="Show answers in one category, or choose All categories to see every saved answer." /></div><div className="help-inline"><label className="answer-library-favorite"><input type="checkbox" checked={favoritesOnly} onChange={event => setFavoritesOnly(event.target.checked)} /> Favorites only</label><InfoButton label="Favorites filter" content="Limit the list to answers you marked as favorites." /></div><div className="help-inline"><label className="answer-library-favorite"><input type="checkbox" checked={learnedOnly} onChange={event => setLearnedOnly(event.target.checked)} /> Learned answers only</label><InfoButton label="Learned answers filter" content="Show answers added through easyApply's optional answer-learning setting." /></div></div>
    </div>
    {loading ? <p role="status">Loading saved answers…</p> : !visible.length ? <p>{answers.length ? "No answers match these filters." : "No answers saved yet."}</p> : <div className="answer-library-list">{visible.map(item => <article key={item.id}>
      <div className="answer-library-entry-heading"><div><h3>{item.question}</h3><span>{title(item.category)} · {item.source} · {item.verification} · {Math.round(item.confidence * 100)}% confidence · Used {item.usageCount} {item.usageCount === 1 ? "time" : "times"}{item.roleTypes.length ? ` · ${item.roleTypes.join(", ")}` : ""}</span></div><div className="help-inline"><button type="button" aria-label={item.favorite ? "Remove favorite" : "Add favorite"} aria-pressed={item.favorite} disabled={busy} onClick={() => void toggleFavorite(item)}>{item.favorite ? "★" : "☆"}</button><InfoButton label="Favorite answer" content="Favorites appear first in the library and can be filtered with Favorites only." /></div></div>
      <p>{item.answer}</p>{item.questionVariants.length > 0 && <small>Question variants: {item.questionVariants.join(" · ")}</small>}{item.previousAnswers.length > 0 && <details><summary>Previous answers ({item.previousAnswers.length})</summary>{item.previousAnswers.map((answer,index) => <p key={`${index}:${answer}`}>{answer} <button type="button" disabled={busy} onClick={async () => { if (!window.confirm("Restore this previous answer?")) return; setBusy(true); try { setAnswers(await editAnswer(item.id, {answer,previousAnswers:[...item.previousAnswers.filter((_,i) => i !== index),item.answer].slice(-10),verification:"user-approved",confidence:0.8})); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not restore this answer."); } finally { setBusy(false); } }}>Restore</button></p>)}</details>}{item.tags.length > 0 && <small>Tags: {item.tags.join(", ")}</small>}
      <small>Suggested {item.suggestedCount} · accepted {item.acceptedCount} · rejected {item.rejectedCount} · successful fills {item.successfulUseCount}{item.lastUsedAt ? ` · last used ${new Date(item.lastUsedAt).toLocaleDateString()}` : ""}</small>
      <div className="answer-library-actions">{item.verification !== "verified" && <button type="button" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { setAnswers(await editAnswer(item.id, {verification:"verified",confidence:1})); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not verify this answer."); } finally { setBusy(false); } }}>Mark verified</button>}<div className="help-inline"><button type="button" disabled={busy} onClick={() => startEdit(item)}>Edit</button><InfoButton label="Edit saved answer" content="Open this entry in the editor to change its answer, category, tags, and matching details." /></div><div className="help-inline"><button type="button" className="danger" disabled={busy} onClick={() => void remove(item)}>Delete</button><InfoButton label="Delete saved answer" content="Remove this answer from the library. If you continue in the confirmation, it can no longer be suggested." /></div></div>
    </article>)}</div>}
    <p className="answer-library-privacy">Saved locally in this Chrome profile. This library is for ordinary application answers; never store passwords, API keys, identity numbers, or legal declarations here.</p>
  </section>;
}
