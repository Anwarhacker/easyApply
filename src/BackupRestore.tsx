import React, { useEffect, useState } from "react";
import { InfoButton } from "./InfoButton";
import {
  backupCategories,
  createBackup,
  importBackup,
  parseBackup,
  previewBackupImport,
  previewBackupImportWithSnapshot,
  type Backup,
  type Category,
  type ImportPreview,
} from "./backup";
import { getLockGuarantee } from "./locks";

export function BackupRestore() {
  const [selected, setSelected] = useState<Category[]>(
    backupCategories.map((x) => x.id),
  );
  const [backup, setBackup] = useState<Backup | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [lastExport, setLastExport] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void chrome.storage.local
      .get("easyapply.backup.last-export")
      .then((row) =>
        setLastExport(
          typeof row["easyapply.backup.last-export"] === "string"
            ? row["easyapply.backup.last-export"]
            : "",
        ),
      )
      .catch(() => {});
  }, []);
  async function exportData() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await createBackup(selected);
      const blob = new Blob([JSON.stringify(result, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      if (blob.size > 20 * 1024 * 1024)
        throw Error(
          "This backup is larger than the 20 MB import limit. Export fewer categories or leave out stored resumes.",
        );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `easyApply-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      // Chrome may still be resolving a blob: download after the anchor has
      // been removed. Keep its object URL alive long enough for the download
      // manager to consume the file.
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      const savedAt = new Date().toISOString();
      await chrome.storage.local.set({
        "easyapply.backup.last-export": savedAt,
      });
      setLastExport(savedAt);
      setMessage("Backup downloaded successfully.");
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Export failed. Check available storage and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function selectFile(file?: File) {
    setBackup(null);
    setPreview(null);
    setError("");
    setMessage("");
    if (!file) return;
    setBusy(true);
    try {
      const parsed=await parseBackup(file);
      const planned=await previewBackupImport(parsed,mode);
      setBackup(parsed);
      setPreview(planned);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not read this backup file.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function applyImport() {
    if (!backup) return;
    setBusy(true);
    setError("");
    let currentPreview:ImportPreview;
    let snapshotToken:string;
    try {
      const planned=await previewBackupImportWithSnapshot(backup,mode);
      currentPreview=planned.preview;
      snapshotToken=planned.snapshotToken;
      setPreview(currentPreview);
    }
    catch(e) { setBusy(false); setError(e instanceof Error?e.message:"Unable to calculate import changes."); return; }
    const scope = backup.metadata.categories
      .map((id) => backupCategories.find((item) => item.id === id)?.label ?? id)
      .join(", ");
    const summary=backup.metadata.categories.map(id=>{
      const item=currentPreview[id as Category];
      const label=backupCategories.find(category=>category.id===id)?.label??id;
      return `${label}: add ${item.add}, update ${item.update}, retain ${item.retain}, remove ${item.remove}`;
    }).join("\n");
    const warning =
      mode === "replace"
        ? `Replace the following categories with this backup? Existing data in these categories will be replaced:\n\n${scope}\n\n${summary}\n\nEncrypted identity, saved account passwords, and AI credentials are never changed.`
        : `Merge these categories? Imported versions update matching records. For matching Answer Library questions, the imported answer wins.\n\n${summary}`;
    if (!window.confirm(warning)) { setBusy(false); return; }
    setMessage("");
    try {
      const changed = await importBackup(backup, mode, { expectedPreview: currentPreview, expectedSnapshot: snapshotToken });
      const totals=Object.values(changed).reduce((sum,count)=>({add:sum.add+count.add,update:sum.update+count.update,retain:sum.retain+count.retain,remove:sum.remove+count.remove}),{add:0,update:0,retain:0,remove:0});
      setMessage(
        `Import complete: ${totals.add} added, ${totals.update} updated, ${totals.retain} retained, ${totals.remove} removed (${scope}).`,
      );
      setBackup(null);
      setPreview(null);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Import failed. Existing data was not confirmed as restored.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function chooseMode(next:"merge"|"replace") {
    setMode(next);
    if(!backup) return;
    setBusy(true); setError("");
    try { setPreview(await previewBackupImport(backup,next)); }
    catch(e) { setPreview(null); setError(e instanceof Error?e.message:"Unable to calculate import changes."); }
    finally { setBusy(false); }
  }
  return (
    <section className="card backup-restore" aria-labelledby="backup-heading">
      <h1 id="backup-heading">
        Backup &amp; Restore
      </h1>
      <p>
        Export or restore your easyApply data locally. Backups can contain
        personal application information; keep the downloaded file somewhere
        private.
      </p>
      <h2 className="help-inline">Export data<InfoButton label="Export data" content="Choose which categories to include. The JSON can contain personal information, so store and share it carefully." /></h2>
      <fieldset disabled={busy} className="backup-categories">
        <legend>Choose categories to include</legend>
        {backupCategories.map((item) => (
          <label key={item.id}>
            <input
              type="checkbox"
              checked={selected.includes(item.id)}
              onChange={(event) =>
                setSelected((current) =>
                  event.target.checked
                    ? [...current, item.id]
                    : current.filter((id) => id !== item.id),
                )
              }
            />
            {item.label}
          </label>
        ))}
      </fieldset>
      <div className="help-inline"><button
        type="button"
        className="highlight-action"
        disabled={busy || selected.length === 0}
        onClick={() => void exportData()}
      >
        {busy ? "Working…" : "Export Selected Data"}
      </button><InfoButton label="Export selected data" content="Download the selected easyApply data as JSON. Stored resume files may be included; encrypted identity numbers, saved account credentials, and AI credentials are excluded. Keep the file secure." /></div>
      <p className="backup-muted">
        Exported resume files are embedded in the JSON. Encrypted identity
        numbers, saved account credentials, AI provider keys and session tokens
        are excluded. Re-enter these on the destination device.
      </p>
      <p>
        Last export:{" "}
        {lastExport ? new Date(lastExport).toLocaleString() : "Never"}
      </p>
      <h2 className="help-inline">Import JSON file<InfoButton label="Import backup" content="Choose an easyApply JSON backup. The file is validated and its changes are previewed before you confirm an import." /></h2>
      <div className="help-inline"><label className="backup-file">
        Choose an easyApply backup
        <input
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(event) => void selectFile(event.currentTarget.files?.[0])}
        />
      </label><InfoButton label="Choose backup file" content="Select a valid easyApply JSON export no larger than 20 MB. Invalid or unsupported files are rejected before changes are applied." /></div>
      {backup && (
        <div className="backup-preview" aria-live="polite">
          <h3 className="help-inline">Import preview<InfoButton label="Import preview" content="Review the displayed add, update, retain, and remove counts before continuing. The preview is recalculated when you change the import mode." /></h3>
          <p>Created {new Date(backup.exportedAt).toLocaleString()}</p>
          {preview&&<div className="backup-change-summary"><h4>Change summary</h4><table><thead><tr><th>Category</th><th>Add</th><th>Update</th><th>Retain</th><th>Remove</th></tr></thead><tbody>{backup.metadata.categories.map(id=>{const counts=preview[id];return <tr key={id}><th>{backupCategories.find(item=>item.id===id)?.label??id}</th><td>{counts.add}</td><td>{counts.update}</td><td>{counts.retain}</td><td>{counts.remove}</td></tr>;})}</tbody></table></div>}
          <div className="help-inline"><label>
            Import mode{" "}
            <select
              value={mode}
              disabled={busy}
              onChange={(event) => void chooseMode(event.target.value as "merge" | "replace")}
            >
              <option value="merge">Merge data</option>
              <option value="replace">Replace included categories</option>
            </select>
          </label><InfoButton label="Import mode" content={mode === "merge" ? "Merge updates matching records and keeps unrelated existing records. Imported matching Answer Library entries take precedence." : "Replace overwrites only the categories listed in this backup and may remove existing records in those categories. Review the change summary before confirming."} /></div>
          <p>
            {mode === "merge"
              ? "Matching IDs are updated from the backup; unrelated existing records are preserved. For matching Answer Library questions, the imported entry wins."
              : "Only the categories listed above are replaced. Other data, including encrypted vaults and credentials, stays untouched."}
          </p>
          <div>
            <div className="help-inline"><button
              type="button"
              disabled={busy}
              onClick={() => setBackup(null)}
            >
              Cancel
            </button>{" "}
            <button
              type="button"
              className="highlight-action"
              disabled={busy}
              onClick={() => void applyImport()}
            >
              {busy ? "Importing…" : "Import Data"}
            </button><InfoButton label="Confirm import" content="Apply the validated changes after reviewing the summary. easyApply will ask you to confirm the import and will attempt to restore previous data if saving fails." /></div>
          </div>
        </div>
      )}
      {message && (
        <p className="backup-success" role="status">
          {message}
        </p>
      )}
      {getLockGuarantee() === "single-context" && (
        <p className="backup-error" role="status">
          Cross-window locking is unavailable in this browser context. Close other easyApply windows before importing or exporting data.
        </p>
      )}
      {error && (
        <p className="backup-error" role="alert">
          {error}
        </p>
      )}
      <p className="backup-muted">
        Backups include job profiles, tracker records, saved answers, reusable
        custom information, learning preferences, active profile selection and
        stored resume files. Extension infrastructure, temporary state and
        browser settings are excluded.
      </p>
    </section>
  );
}
