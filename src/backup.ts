import { z } from "zod";
import { profileSchema, type Profile, type Application } from "./model";
import { applicationSchema } from "./security";
import { savedAnswerSchema, type SavedAnswer } from "./answer-library";
import { customEntrySchema, type CustomEntry } from "./custom-info";
import { migrateProfile } from "./fresher";
import { questionKey } from "./field-memory";
import {
  getStoredResumeDirect,
  saveStoredResumeItemDirect,
  deleteStoredResumeDirect,
  listStoredResumeIdsDirect,
  resumeItemSchema,
  validateResumeItemData,
  type StoredResume,
} from "./resume-vault";
import { withLocks } from "./locks";

const formatVersion = 2;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const categories = ["profiles", "applications", "activeProfileId", "answerLibrary", "customEntries", "learningPreferences", "resumes"] as const;
type Category = typeof categories[number];
type LearningPreference = boolean | { autoLearn?:boolean; preselectVerified?:boolean };
type Payload = { profiles?:Profile[]; applications?:Application[]; activeProfileId?:string; answerLibrary?:SavedAnswer[]; customEntries?:Record<string,CustomEntry[]>; learningPreferences?:Record<string,LearningPreference>; resumes?:Record<string,StoredResume> };
export type Backup = { app: "easyApply"; formatVersion: number; exportedAt: string; data: Payload; metadata: { categories: Category[]; schemaVersion: number } };
const profileList = z.array(profileSchema).max(100).refine(rows => new Set(rows.map(row => row.id)).size === rows.length, "Profile IDs must be unique.");
const appList = z.array(applicationSchema).max(5000).refine(rows => new Set(rows.map(row => row.id)).size === rows.length, "Application IDs must be unique.");
const answerList = z.array(savedAnswerSchema).max(500);
const customList = z.record(z.string().max(100), z.array(customEntrySchema).max(100)).refine(rows=>Object.keys(rows).length<=100,"At most 100 profiles can have custom information.");
const resumeSchema = z.record(z.string().max(100), resumeItemSchema).refine(rows=>Object.keys(rows).length<=100,"At most 100 stored resumes can be imported.");

function rejectUnknownKeys(value:unknown, allowed:string[], context:string) {
  if(value&&typeof value==="object"&&!Array.isArray(value)) {
    const unknown=Object.keys(value).filter(key=>!allowed.includes(key));
    if(unknown.length) throw Error(`${context} contains unsupported fields: ${unknown.join(", ")}.`);
  }
}

function validateData(input: unknown): Payload {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Backup is missing its data object.");
  const data = input as Record<string, unknown>;
  const unknownKeys = Object.keys(data).filter(key => !categories.includes(key as Category));
  if (unknownKeys.length) throw Error(`Unsupported data categories: ${unknownKeys.join(", ")}.`);
  const output: Payload = {};
  if (data.profiles !== undefined) {
    if (!Array.isArray(data.profiles)) throw Error("Profiles must be an array.");
    for(const profile of data.profiles) {
      rejectUnknownKeys(profile,Object.keys(profileSchema.shape),"A profile");
      if(profile&&typeof profile==="object"&&"values" in profile) rejectUnknownKeys(profile.values,Object.keys(profileSchema.shape.values.shape),"Profile values");
    }
    const migrated = data.profiles.map(migrateProfile);
    output.profiles = profileList.parse(migrated);
  }
  if (data.applications !== undefined) {
    if(Array.isArray(data.applications)) for(const row of data.applications) rejectUnknownKeys(row,Object.keys(applicationSchema.shape),"An application record");
    output.applications = appList.parse(data.applications);
  }
  if (data.activeProfileId !== undefined) output.activeProfileId = z.string().max(100).parse(data.activeProfileId);
  if (data.answerLibrary !== undefined) {
    if(Array.isArray(data.answerLibrary)) for(const row of data.answerLibrary) rejectUnknownKeys(row,Object.keys(savedAnswerSchema.shape),"An Answer Library entry");
    const parsed = answerList.parse(data.answerLibrary);
    if (new Set(parsed.map(x=>x.id)).size !== parsed.length) throw Error("Answer Library contains duplicate IDs.");
    output.answerLibrary = parsed;
  }
  if (data.customEntries !== undefined) {
    if(data.customEntries&&typeof data.customEntries==="object"&&!Array.isArray(data.customEntries)) for(const rows of Object.values(data.customEntries)) if(Array.isArray(rows)) for(const row of rows) rejectUnknownKeys(row,Object.keys(customEntrySchema.shape),"A custom information entry");
    const parsed=customList.parse(data.customEntries);
    for(const [profileId,rows] of Object.entries(parsed)) if(new Set(rows.map(row=>row.id)).size!==rows.length) throw Error(`Custom information for ${profileId} contains duplicate IDs.`);
    output.customEntries = parsed;
  }
  if (data.learningPreferences !== undefined) output.learningPreferences = z.record(z.string().max(100), z.union([
    z.boolean(),
    z.object({autoLearn:z.boolean().optional(),preselectVerified:z.boolean().optional()}).strict(),
  ])).refine(rows=>Object.keys(rows).length<=100,"At most 100 learning preferences can be imported.").parse(data.learningPreferences);
  if (data.resumes !== undefined) {
    const resumes=resumeSchema.parse(data.resumes);
    for (const resume of Object.values(resumes)) validateResumeItemData(resume);
    output.resumes = resumes;
  }
  return output;
}

export async function createBackup(selected: Category[] = [...categories]): Promise<Backup> {
  const headLocks: string[] = [];
  if (selected.includes("profiles") || selected.includes("activeProfileId") || selected.includes("customEntries") || selected.includes("learningPreferences") || selected.includes("resumes")) {
    headLocks.push("easyapply-field-memory");
  }
  if (selected.includes("applications")) headLocks.push("easyapply-applications");
  if (selected.includes("answerLibrary")) headLocks.push("easyapply-answer-library");
  return withLocks(headLocks, async () => {
    const raw = await chrome.storage.local.get(["profiles", "applications", "activeProfileId", "easyapply.answer-library"]);
    const ids = Array.isArray(raw.profiles) ? raw.profiles.map((p: {id:string})=>p.id) : [];
    const tailLocks: string[] = [
      ...(selected.includes("customEntries") ? [...new Set(ids)].sort().map(id => `easyApply-custom:${id}`) : []),
      ...(selected.includes("resumes") ? ["easyapply-resumes"] : []),
    ];
    return withLocks(tailLocks, async () => {
      const all: Payload = {};
      if (selected.includes("profiles")) all.profiles = profileList.parse((Array.isArray(raw.profiles) ? raw.profiles : []).map(migrateProfile));
      if (selected.includes("applications")) all.applications = appList.parse(raw.applications ?? []);
      if (selected.includes("activeProfileId")) all.activeProfileId = z.string().max(100).parse(raw.activeProfileId ?? "");
      if (selected.includes("answerLibrary")) all.answerLibrary = answerList.parse(raw["easyapply.answer-library"] ?? []);
      if (selected.includes("customEntries") || selected.includes("learningPreferences")) {
        const keys = ids.flatMap((id:string)=>[...(selected.includes("customEntries")?[`custom:${id}`]:[]),...(selected.includes("learningPreferences")?[`easyapply.learning:${id}`,`easyapply.learned-autofill:${id}`]:[])]);
        const extra = keys.length ? await chrome.storage.local.get(keys) : {};
        if (selected.includes("customEntries")) all.customEntries = customList.parse(Object.fromEntries(ids.map((id:string)=>[id,extra[`custom:${id}`] ?? []])));
        if (selected.includes("learningPreferences")) all.learningPreferences = Object.fromEntries(ids.flatMap((id:string)=>{
          const preference: {autoLearn?:boolean;preselectVerified?:boolean} = {};
          if (extra[`easyapply.learning:${id}`] !== undefined) preference.autoLearn = z.boolean().parse(extra[`easyapply.learning:${id}`]);
          if (extra[`easyapply.learned-autofill:${id}`] !== undefined) preference.preselectVerified = z.boolean().parse(extra[`easyapply.learned-autofill:${id}`]);
          return Object.keys(preference).length ? [[id,preference]] : [];
        }));
      }
      if (selected.includes("resumes")) {
        const resumes: Record<string, StoredResume> = {};
        for (const profile of (Array.isArray(raw.profiles) ? raw.profiles : []) as Profile[]) {
          const resume = await getStoredResumeDirect(profile.id);
          if (resume) resumes[profile.id] = resume;
        }
        all.resumes = resumes;
      }
      const data = validateData(all);
      return { app:"easyApply", formatVersion, exportedAt:new Date().toISOString(), data, metadata:{categories:selected, schemaVersion:formatVersion} };
    });
  });
}

export async function parseBackup(file: File): Promise<Backup> {
  if (file.size === 0) throw Error("The selected file is empty.");
  if (file.size > MAX_FILE_BYTES) throw Error("Backup files must be 20 MB or smaller.");
  let parsed: unknown;
  try { parsed = JSON.parse(await file.text()); } catch { throw Error("This file is not valid JSON. Choose an easyApply backup file."); }
  return validateBackupEnvelope(parsed);
}

function validateBackupEnvelope(input:unknown):Backup {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Backup must be a JSON object.");
  const backup=input as Record<string,unknown>;
  rejectUnknownKeys(backup,["app","formatVersion","exportedAt","data","metadata"],"Backup file");
  if (backup.app !== "easyApply") throw Error("This backup was not created by easyApply.");
  if (backup.formatVersion !== 1 && backup.formatVersion !== formatVersion) throw Error("This backup format version is not supported.");
  if (!backup.metadata || typeof backup.metadata !== "object" || !Array.isArray((backup.metadata as {categories?:unknown}).categories)) throw Error("Backup metadata is missing its category list.");
  rejectUnknownKeys(backup.metadata,["categories","schemaVersion"],"Backup metadata");
  const data = validateData(backup.data);
  const listed = (backup.metadata as {categories:unknown[]}).categories;
  const dataCategories = Object.keys(data);
  if (listed.some(x=>typeof x!=="string" || !categories.includes(x as Category)) || new Set(listed).size !== listed.length || listed.length !== dataCategories.length || listed.some(x=>typeof x!=="string" || !(x in data)) || dataCategories.some(x=>!listed.includes(x))) throw Error("Backup category metadata must exactly match its data categories.");
  if ((backup.metadata as {schemaVersion?:unknown}).schemaVersion !== backup.formatVersion) throw Error("This backup schema version is not supported.");
  if (data.activeProfileId && data.profiles && !data.profiles.some(profile=>profile.id===data.activeProfileId)) throw Error("The active profile ID does not match any profile in this backup.");
  return { app:"easyApply", formatVersion:backup.formatVersion as number, exportedAt:z.iso.datetime().parse(backup.exportedAt), data, metadata:{categories:listed as Category[], schemaVersion:backup.formatVersion as number} };
}

function byIdMerge<T extends {id:string}>(current:T[], incoming:T[], replace:boolean):T[] {
  if (replace) return incoming;
  const map = new Map(current.map(row=>[row.id,row]));
  for (const row of incoming) map.set(row.id,row); // imported version wins same-ID conflicts; unrelated rows remain
  return [...map.values()];
}
export type { Category };
export const backupCategories: {id:Category;label:string}[] = [
  {id:"profiles",label:"Job profiles and personal details"},{id:"applications",label:"Application tracker"},{id:"activeProfileId",label:"Active profile selection"},{id:"answerLibrary",label:"Answer Library"},{id:"customEntries",label:"Reusable custom information"},{id:"learningPreferences",label:"Learning preferences"},{id:"resumes",label:"Stored resume files"},
];

export type ChangeCounts = { add:number; update:number; retain:number; remove:number };
export type ImportPreview = Record<Category, ChangeCounts>;
type ImportPlan = { writes:Record<string,unknown>; removeKeys:string[]; touchedKeys:string[]; priorStorage:Record<string,unknown>; priorResumes:Record<string,StoredResume|null>; resumeWrites:Record<string,StoredResume>; removeResumeIds:string[]; preview:ImportPreview; snapshotToken:string };

function emptyPreview(): ImportPreview {
  return Object.fromEntries(categories.map(category=>[category,{add:0,update:0,retain:0,remove:0}])) as ImportPreview;
}
function stableStringify(value:unknown):string {
  return JSON.stringify(value,(_key,current:unknown)=>current&&typeof current==="object"&&!Array.isArray(current)
    ?Object.fromEntries(Object.keys(current).filter(key=>(current as Record<string,unknown>)[key]!==undefined).sort().map(key=>[key,(current as Record<string,unknown>)[key]]))
    :current);
}
function summarize<T>(before:T[], after:T[], id:(row:T)=>string):ChangeCounts {
  const result:ChangeCounts={add:0,update:0,retain:0,remove:0};
  const oldById=new Map(before.map(row=>[id(row),row]));
  const nextById=new Map(after.map(row=>[id(row),row]));
  for (const [key,row] of nextById) {
    const old=oldById.get(key);
    if (old===undefined) result.add++;
    else if (stableStringify(old)===stableStringify(row)) result.retain++;
    else result.update++;
  }
  for (const key of oldById.keys()) if (!nextById.has(key)) result.remove++;
  return result;
}

async function planImport(backup:Backup, mode:"merge"|"replace"):Promise<ImportPlan> {
  backup=validateBackupEnvelope(backup);
  const data=validateData(backup.data);
  const current=await chrome.storage.local.get(null);
  const oldProfiles=profileList.parse((Array.isArray(current.profiles)?current.profiles:[]).map(migrateProfile));
  const oldApplications=appList.parse(current.applications??[]);
  const oldAnswers=answerList.parse(current["easyapply.answer-library"]??[]);
  const oldCustom:Record<string,CustomEntry[]>={};
  const oldLearning:Record<string,boolean>={};
  const oldLearnedAutofill:Record<string,boolean>={};
  const inspectCustom=!!data.customEntries||(mode==="replace"&&!!data.profiles);
  const inspectLearning=!!data.learningPreferences||(mode==="replace"&&!!data.profiles);
  for (const [key,value] of Object.entries(current)) {
    if (inspectCustom&&key.startsWith("custom:")) oldCustom[key.slice(7)]=z.array(customEntrySchema).max(100).parse(value);
    if (inspectLearning&&key.startsWith("easyapply.learning:")) oldLearning[key.slice("easyapply.learning:".length)]=z.boolean().parse(value);
    if (inspectLearning&&key.startsWith("easyapply.learned-autofill:")) oldLearnedAutofill[key.slice("easyapply.learned-autofill:".length)]=z.boolean().parse(value);
  }
  const replace=mode==="replace";
  const profiles=data.profiles ? byIdMerge(oldProfiles,data.profiles,replace) : oldProfiles;
  const profileIds=new Set(profiles.map(profile=>profile.id));
  const currentActive=typeof current.activeProfileId==="string"?current.activeProfileId:undefined;
  const activeProfileId=data.activeProfileId??currentActive;
  if (data.activeProfileId&& !profileIds.has(data.activeProfileId)) throw Error("The active profile ID must refer to a profile that will exist after import.");
  if (replace&&data.profiles&&currentActive&&!profileIds.has(currentActive)&&data.activeProfileId===undefined) throw Error("Replacing profiles would invalidate the current active profile. Include the Active profile selection category.");
  const incomingCustom=(data.customEntries??{}) as Record<string,CustomEntry[]>;
  const incomingLearning=(data.learningPreferences??{}) as Record<string,LearningPreference>;
  const incomingResumes=(data.resumes??{}) as Record<string,StoredResume>;
  for (const id of [...Object.keys(incomingCustom),...Object.keys(incomingLearning),...Object.keys(incomingResumes)]) {
    if (!profileIds.has(id)) throw Error(`Backup contains data for missing profile ${id}. Include that profile or remove its linked data.`);
  }
  const inspectResumes=!!data.resumes||(replace&&!!data.profiles);
  const resumeIds=inspectResumes?await listStoredResumeIdsDirect():[];
  const oldResumes:Record<string,StoredResume>={};
  for (const id of resumeIds) { const resume=await getStoredResumeDirect(id); if(resume) oldResumes[id]=resume; }
  if (replace&&data.profiles) {
    const orphanCustom=Object.keys(oldCustom).some(id=>!profileIds.has(id));
    const orphanLearning=[...Object.keys(oldLearning),...Object.keys(oldLearnedAutofill)].some(id=>!profileIds.has(id));
    const orphanResumes=Object.keys(oldResumes).some(id=>!profileIds.has(id));
    if (orphanCustom&&!data.customEntries) throw Error("Replacing profiles would orphan custom information. Include the Reusable custom information category in this backup.");
    if (orphanLearning&&!data.learningPreferences) throw Error("Replacing profiles would orphan learning preferences. Include the Learning preferences category in this backup.");
    if (orphanResumes&&!data.resumes) throw Error("Replacing profiles would orphan stored resumes. Include the Stored resume files category in this backup.");
  }
  const nextCustom:Record<string,CustomEntry[]>={...oldCustom};
  if(data.customEntries) {
    if(replace) { for(const key of Object.keys(nextCustom)) delete nextCustom[key]; }
    for(const [id,rows] of Object.entries(incomingCustom)) nextCustom[id]=byIdMerge(oldCustom[id]??[],rows,replace);
  }
  const nextLearning:Record<string,boolean>=replace?{}:{...oldLearning};
  const nextLearnedAutofill:Record<string,boolean>=replace?{}:{...oldLearnedAutofill};
  if(data.learningPreferences) {
    for(const [id,preference] of Object.entries(incomingLearning)) {
      if(typeof preference==="boolean") {
        nextLearning[id]=preference;
        // Version 1 backups contain only automatic-learning preferences.
        if(replace&&oldLearnedAutofill[id]!==undefined) nextLearnedAutofill[id]=oldLearnedAutofill[id];
        continue;
      }
      if(preference.autoLearn!==undefined) nextLearning[id]=preference.autoLearn;
      else if(replace&&oldLearning[id]!==undefined) nextLearning[id]=oldLearning[id];
      if(preference.preselectVerified!==undefined) nextLearnedAutofill[id]=preference.preselectVerified;
      else if(replace&&oldLearnedAutofill[id]!==undefined) nextLearnedAutofill[id]=oldLearnedAutofill[id];
    }
  }
  const nextResumes:Record<string,StoredResume>={...oldResumes};
  if(data.resumes) {
    if(replace) for(const key of Object.keys(nextResumes)) delete nextResumes[key];
    for(const [id,item] of Object.entries(incomingResumes)) {
      const old=oldResumes[id];
      nextResumes[id]=replace||!old||old.updatedAt<=item.updatedAt?item:old;
    }
  }
  const nextApplications=data.applications?byIdMerge(oldApplications,data.applications,replace):oldApplications;
  const answerById=data.answerLibrary?byIdMerge(oldAnswers,data.answerLibrary,replace):oldAnswers;
  const answerQuestions=new Map<string,SavedAnswer>();
  for(const answer of answerById) {
    const key=questionKey(answer.question);
    const existing=answerQuestions.get(key);
    if(!existing) { answerQuestions.set(key,answer); continue; }
    const previousAnswers=[...new Set([
      ...answer.previousAnswers,
      ...existing.previousAnswers,
      ...(existing.answer===answer.answer?[]:[existing.answer]),
    ])].filter(prev=>prev!==answer.answer).slice(-10);
    answerQuestions.set(key, previousAnswers.length===answer.previousAnswers.length ? answer : { ...answer, previousAnswers });
  }
  const nextAnswers=[...answerQuestions.values()];
  const writes:Record<string,unknown>={}; const removeKeys:string[]=[];
  if(data.profiles) writes.profiles=profiles;
  if(data.applications) writes.applications=nextApplications;
  if(data.activeProfileId!==undefined) writes.activeProfileId=data.activeProfileId;
  if(data.answerLibrary) writes["easyapply.answer-library"]=nextAnswers;
  const selectedCustom=!!data.customEntries, selectedLearning=!!data.learningPreferences;
  if(selectedCustom) for(const [id,rows] of Object.entries(nextCustom)) writes[`custom:${id}`]=rows;
  if(selectedLearning) for(const [id,value] of Object.entries(nextLearning)) writes[`easyapply.learning:${id}`]=value;
  if(selectedLearning) for(const [id,value] of Object.entries(nextLearnedAutofill)) writes[`easyapply.learned-autofill:${id}`]=value;
  if(replace&&selectedCustom) for(const key of Object.keys(current)) if(key.startsWith("custom:")&&!(key.slice(7) in nextCustom)) removeKeys.push(key);
  if(replace&&selectedLearning) for(const key of Object.keys(current)) if(key.startsWith("easyapply.learning:")&&!(key.slice("easyapply.learning:".length) in nextLearning)) removeKeys.push(key);
  if(replace&&selectedLearning) for(const key of Object.keys(current)) if(key.startsWith("easyapply.learned-autofill:")&&!(key.slice("easyapply.learned-autofill:".length) in nextLearnedAutofill)) removeKeys.push(key);
  const resumeWrites:Record<string,StoredResume>={}; const removeResumeIds:string[]=[];
  if(data.resumes) {
    for(const [id,item] of Object.entries(nextResumes)) if(incomingResumes[id]&&item===incomingResumes[id]) resumeWrites[id]=item;
    if(replace) for(const id of Object.keys(oldResumes)) if(!(id in nextResumes)) removeResumeIds.push(id);
  }
  const preview=emptyPreview();
  if(data.profiles) preview.profiles=summarize(oldProfiles,profiles,row=>row.id);
  if(data.applications) preview.applications=summarize(oldApplications,nextApplications,row=>row.id);
  if(data.answerLibrary) preview.answerLibrary=summarize(oldAnswers,nextAnswers,row=>row.id);
  if(data.customEntries) preview.customEntries=summarize(Object.entries(oldCustom).flatMap(([profileId,rows])=>rows.map(row=>({profileId,...row}))),Object.entries(nextCustom).flatMap(([profileId,rows])=>rows.map(row=>({profileId,...row}))),row=>`${row.profileId}:${row.id}`);
  if(data.learningPreferences) {
    const ids=new Set([...Object.keys(oldLearning),...Object.keys(oldLearnedAutofill),...Object.keys(nextLearning),...Object.keys(nextLearnedAutofill)]);
    preview.learningPreferences=summarize(
      [...ids].filter(profileId=>oldLearning[profileId]!==undefined||oldLearnedAutofill[profileId]!==undefined).map(profileId=>({profileId,autoLearn:oldLearning[profileId],preselectVerified:oldLearnedAutofill[profileId]})),
      [...ids].filter(profileId=>nextLearning[profileId]!==undefined||nextLearnedAutofill[profileId]!==undefined).map(profileId=>({profileId,autoLearn:nextLearning[profileId],preselectVerified:nextLearnedAutofill[profileId]})),
      row=>row.profileId,
    );
  }
  if(data.resumes) preview.resumes=summarize(Object.entries(oldResumes).map(([profileId,value])=>({profileId,value})),Object.entries(nextResumes).map(([profileId,value])=>({profileId,value})),row=>row.profileId);
  if(data.activeProfileId!==undefined) preview.activeProfileId=summarize(currentActive?[{id:"active",value:currentActive}]:[],activeProfileId?[{id:"active",value:activeProfileId}]:[],row=>row.id);
  const touchedKeys=[...new Set([...Object.keys(writes),...removeKeys])];
  const touchedResumeIds=[...new Set([...Object.keys(resumeWrites),...removeResumeIds])];
  // Hash the exact pre-import state of all touched categories and records so even
  // same-count concurrent edits (e.g. changing a profile email while update count
  // remains 1) are detected between preview and commit.
  const snapshotPayload = {
    mode,
    categories: backup.metadata.categories,
    profiles: data.profiles ? oldProfiles : undefined,
    applications: data.applications ? oldApplications : undefined,
    activeProfileId: data.activeProfileId !== undefined ? currentActive : undefined,
    answerLibrary: data.answerLibrary ? oldAnswers : undefined,
    customEntries: inspectCustom ? oldCustom : undefined,
    learning: inspectLearning ? oldLearning : undefined,
    learnedAutofill: inspectLearning ? oldLearnedAutofill : undefined,
    resumes: inspectResumes ? oldResumes : undefined,
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(stableStringify(snapshotPayload)),
  );
  const snapshotToken = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
  return {writes,removeKeys,touchedKeys,priorStorage:Object.fromEntries(touchedKeys.map(key=>[key,current[key]])),priorResumes:Object.fromEntries(touchedResumeIds.map(id=>[id,oldResumes[id]??null])),resumeWrites,removeResumeIds,preview,snapshotToken};
}

function readLocksForBackup(backup: Backup, mode: "merge" | "replace"): { head: string[]; includeCustom: boolean; includeResumes: boolean } {
  const data = backup.data;
  const replace = mode === "replace";
  const head: string[] = [];
  if (data.profiles || data.activeProfileId !== undefined || data.customEntries || data.learningPreferences || data.resumes) {
    head.push("easyapply-field-memory");
  }
  if (data.applications) head.push("easyapply-applications");
  if (data.answerLibrary) head.push("easyapply-answer-library");
  return {
    head,
    includeCustom: !!data.customEntries || (replace && !!data.profiles),
    includeResumes: !!data.resumes || (replace && !!data.profiles),
  };
}

/** Calculate an import preview and a snapshot token under canonical locks. */
export async function previewBackupImportWithSnapshot(backup:Backup,mode:"merge"|"replace"):Promise<{ preview: ImportPreview; snapshotToken: string }> {
  const validated = validateBackupEnvelope(backup);
  const lockSpec = readLocksForBackup(validated, mode);
  return withLocks(lockSpec.head, async () => {
    const customIds = new Set<string>();
    if (lockSpec.includeCustom) {
      const currentKeys = Object.keys(await chrome.storage.local.get(null));
      for (const key of currentKeys) if (key.startsWith("custom:")) customIds.add(key.slice(7));
      for (const id of Object.keys(validated.data.customEntries ?? {})) customIds.add(id);
      for (const profile of validated.data.profiles ?? []) customIds.add(profile.id);
    }
    const tailLocks = [
      ...[...customIds].sort().map(id => `easyApply-custom:${id}`),
      ...(lockSpec.includeResumes ? ["easyapply-resumes"] : []),
    ];
    return withLocks(tailLocks, async () => {
      const plan = await planImport(validated, mode);
      return { preview: plan.preview, snapshotToken: plan.snapshotToken };
    });
  });
}

export async function previewBackupImport(backup:Backup,mode:"merge"|"replace"):Promise<ImportPreview> {
  return (await previewBackupImportWithSnapshot(backup,mode)).preview;
}

export async function importBackup(backup: Backup, mode:"merge"|"replace", options?: { expectedPreview?: ImportPreview; expectedSnapshot?: string }): Promise<ImportPreview> {
  const validated = validateBackupEnvelope(backup);
  return withLocks([
    "easyapply-backup-import",
    "easyapply-field-memory",
    "easyapply-applications",
    "easyapply-answer-library",
  ], async () => {
    const currentKeys = Object.keys(await chrome.storage.local.get(null));
    const customIds = new Set<string>([
      ...currentKeys.filter(key => key.startsWith("custom:")).map(key => key.slice(7)),
      ...Object.keys(validated.data.customEntries ?? {}),
      ...(validated.data.profiles ?? []).map(profile => profile.id),
    ]);
    const tailLocks = [...[...customIds].sort().map(id => `easyApply-custom:${id}`), "easyapply-resumes"];
    return withLocks(tailLocks, async () => {
      const plan=await planImport(validated,mode);
      if (options?.expectedSnapshot && plan.snapshotToken !== options.expectedSnapshot) {
        throw Error("Saved data changed in another window after the import preview was calculated. Review the updated preview before importing.");
      }
      if (options?.expectedPreview && stableStringify(plan.preview) !== stableStringify(options.expectedPreview)) {
        throw Error("Saved data changed in another window after the import preview was calculated. Review the updated preview before importing.");
      }
      try {
    if(Object.keys(plan.writes).length) await chrome.storage.local.set(plan.writes);
    if(plan.removeKeys.length) await chrome.storage.local.remove(plan.removeKeys);
    for(const id of plan.removeResumeIds) await deleteStoredResumeDirect(id);
    for(const [id,item] of Object.entries(plan.resumeWrites)) await saveStoredResumeItemDirect(id,item);
    const check=await chrome.storage.local.get(plan.touchedKeys);
    for(const key of plan.touchedKeys) {
      const expected=key in plan.writes?plan.writes[key]:undefined;
      if(stableStringify(check[key])!==stableStringify(expected)) throw Error(`Saved data verification failed for ${key}.`);
    }
    for(const [id,item] of Object.entries(plan.resumeWrites)) if(stableStringify(await getStoredResumeDirect(id))!==stableStringify(item)) throw Error(`Resume verification failed for profile ${id}.`);
    for(const id of plan.removeResumeIds) if(await getStoredResumeDirect(id)) throw Error(`Resume removal verification failed for profile ${id}.`);
    return plan.preview;
  } catch(error) {
    const failures:string[]=[];
    const restore:Record<string,unknown>={}; const remove:string[]=[];
    for(const key of plan.touchedKeys) {
      if(plan.priorStorage[key]===undefined) remove.push(key);
      else restore[key]=plan.priorStorage[key];
    }
    try { if(Object.keys(restore).length) await chrome.storage.local.set(restore); }
    catch { /* Verify the resulting snapshot below; some APIs can fail after a partial write. */ }
    try { if(remove.length) await chrome.storage.local.remove(remove); }
    catch { /* Verify the resulting snapshot below. */ }
    try {
      const restored=await chrome.storage.local.get(plan.touchedKeys);
      if(plan.touchedKeys.some(key=>stableStringify(restored[key])!==stableStringify(plan.priorStorage[key]))) failures.push("Chrome storage recovery could not be verified");
    } catch { failures.push("Chrome storage recovery verification failed"); }
    for(const [id,item] of Object.entries(plan.priorResumes)) {
      try { if(item) await saveStoredResumeItemDirect(id,item); else await deleteStoredResumeDirect(id); }
      catch { /* Read back the resume below, since the write may have completed before rejecting. */ }
      try { if(stableStringify(await getStoredResumeDirect(id))!==stableStringify(item)) failures.push(`Resume recovery could not be verified for profile ${id}`); }
      catch { failures.push(`Resume recovery verification failed for profile ${id}`); }
    }
    if(failures.length) throw new Error(`Import failed (${error instanceof Error?error.message:"storage error"}). Recovery was incomplete: ${failures.join("; ")}.` ,{cause:error});
    throw new Error(`Import failed. Previous data was restored: ${error instanceof Error?error.message:"storage error"}`,{cause:error});
  }
    });
  });
}
