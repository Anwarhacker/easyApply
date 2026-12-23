import { describe, expect, it, vi } from "vitest";
import { createBackup, parseBackup, importBackup, previewBackupImport, previewBackupImportWithSnapshot, type Backup } from "./backup";
import { savedAnswerSchema } from "./answer-library";
import { blankProfile } from "./model";

import { saveActiveProfile, patchProfileValues, recordApplication } from "./storage";

const resumeStore = vi.hoisted(() => ({ items:new Map<string, {name:string;size:number;type:string;dataBase64:string;updatedAt:string}>(), failBeforeNames:new Set<string>(), failAfterNames:new Set<string>(), failDeleteIds:new Set<string>() }));
vi.mock("./resume-vault", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./resume-vault")>();
  return {
    ...actual,
    getStoredResumeDirect:async (id:string)=>resumeStore.items.get(id)??null,
    listStoredResumeIdsDirect:async ()=>[...resumeStore.items.keys()],
    saveStoredResumeItemDirect:async (id:string,item:{name:string;size:number;type:string;dataBase64:string;updatedAt:string})=>{
      if(resumeStore.failBeforeNames.has(item.name) || item.name==="new.txt"&&!resumeStore.failAfterNames.has(item.name)) throw Error("simulated IndexedDB write failure");
      resumeStore.items.set(id,item);
      if(resumeStore.failAfterNames.has(item.name)) throw Error("simulated IndexedDB write failure after write");
      return item;
    },
    deleteStoredResumeDirect:async (id:string)=>{
      if(resumeStore.failDeleteIds.has(id)) throw Error("simulated IndexedDB delete failure");
      resumeStore.items.delete(id);
    },
  };
});

function file(value: unknown, name="backup.json") {
  return new File([JSON.stringify(value)], name, {type:"application/json"});
}
const empty = {app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T10:00:00.000Z",data:{profiles:[],applications:[],activeProfileId:"",answerLibrary:[],customEntries:{},learningPreferences:{},resumes:{}},metadata:{categories:["profiles","applications","activeProfileId","answerLibrary","customEntries","learningPreferences","resumes"],schemaVersion:1}};

describe("easyApply backup validation",()=>{
  it("accepts an empty valid versioned backup",async()=>{
    await expect(parseBackup(file(empty))).resolves.toMatchObject({app:"easyApply",formatVersion:1});
  });
  it("rejects invalid JSON, the wrong app, and unsupported versions",async()=>{
    await expect(parseBackup(new File(["{"],"bad.json"))).rejects.toThrow("valid JSON");
    await expect(parseBackup(file({...empty,app:"other"}))).rejects.toThrow("not created by easyApply");
    await expect(parseBackup(file({...empty,formatVersion:3}))).rejects.toThrow("version is not supported");
  });
  it("rejects missing and unknown data categories",async()=>{
    await expect(parseBackup(file({...empty,data:undefined}))).rejects.toThrow("missing its data object");
    await expect(parseBackup(file({...empty,data:{unexpected:[]}}))).rejects.toThrow("Unsupported data categories");
  });
  it("rejects duplicate application IDs",async()=>{
    const app={id:"duplicate",company:"Example Inc",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const value={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[app,app]},metadata:{categories:["applications"],schemaVersion:1}};
    await expect(parseBackup(file(value))).rejects.toThrow("Application IDs must be unique");
  });
  it("requires declared categories to exactly match the data and validates active profile references",async()=>{
    await expect(parseBackup(file({...empty,metadata:{...empty.metadata,categories:["profiles"]}}))).rejects.toThrow("exactly match");
    const profile=blankProfile();
    await expect(parseBackup(file({...empty,data:{...empty.data,profiles:[profile],activeProfileId:"missing"}}))).rejects.toThrow("does not match any profile");
  });
  it("rejects oversized and empty files",async()=>{
    await expect(parseBackup(new File([],"empty.json"))).rejects.toThrow("empty");
    await expect(parseBackup(new File(["x".repeat(20*1024*1024+1)],"large.json"))).rejects.toThrow("20 MB or smaller");
  });

  it("restores Chrome storage and the prior resume when an IndexedDB write fails",async()=>{
    const profile={...blankProfile(),id:"p1"};
    const existingApplication={id:"app-old",company:"Existing Inc",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const previous={name:"old.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,YQ==",updatedAt:"2026-01-01T00:00:00.000Z"};
    const incoming={name:"new.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,Yg==",updatedAt:"2026-10-09T00:00:00.000Z"};
    resumeStore.items.clear(); resumeStore.items.set("p1",previous);
    const storage:Record<string,unknown>={profiles:[profile],activeProfileId:"p1",applications:[existingApplication]};
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(key=>typeof key==="string").map(key=>[key,storage[String(key)]]));
      },
      set:async(values:Record<string,unknown>)=>Object.assign(storage,values),
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[],resumes:{p1:incoming}},metadata:{categories:["applications","resumes"],schemaVersion:1}} as Backup;
    await expect(importBackup(backup,"merge")).rejects.toThrow("Previous data was restored");
    expect(storage.applications).toEqual([existingApplication]);
    expect(resumeStore.items.get("p1")).toEqual(previous);
    vi.unstubAllGlobals();
  });
  it("rejects an active profile that will not exist after import",async()=>{
    const storage:Record<string,unknown>={profiles:[]};
    vi.stubGlobal("chrome",{storage:{local:{get:async()=>({...storage}),set:async(values:Record<string,unknown>)=>Object.assign(storage,values)}}});
    const backup={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{activeProfileId:"missing"},metadata:{categories:["activeProfileId"],schemaVersion:1}} as Backup;
    await expect(importBackup(backup,"merge")).rejects.toThrow("must refer to a profile");
    expect(storage.activeProfileId).toBeUndefined();
    vi.unstubAllGlobals();
  });
  it("rejects imports that would orphan profile-owned data when replacing profiles",async()=>{
    const profile={...blankProfile(),id:"p1"};
    const storage:Record<string,unknown>={profiles:[profile],activeProfileId:"p1","custom:p1":[],"easyapply.learning:p1":true};
    vi.stubGlobal("chrome",{storage:{local:{get:async()=>({...storage}),set:async(values:Record<string,unknown>)=>Object.assign(storage,values),remove:async()=>{}}}});
    const backup={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{profiles:[],activeProfileId:""},metadata:{categories:["profiles","activeProfileId"],schemaVersion:1}} as Backup;
    await expect(importBackup(backup,"replace")).rejects.toThrow("orphan custom information");
    expect(storage.profiles).toEqual([profile]);
    vi.unstubAllGlobals();
  });
  it("restores Chrome storage after a partial Chrome storage write failure",async()=>{
    const existingApplication={id:"app-old",company:"Existing Inc",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const storage:Record<string,unknown>={profiles:[],applications:[existingApplication]};
    let failFirstWrite=true;
    vi.stubGlobal("chrome",{storage:{local:{
      get:async()=>({...storage}),
      set:async(values:Record<string,unknown>)=>{Object.assign(storage,values);if(failFirstWrite){failFirstWrite=false;throw Error("simulated Chrome storage failure");}},
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[]},metadata:{categories:["applications"],schemaVersion:1}} as Backup;
    await expect(importBackup(backup,"replace")).rejects.toThrow("Previous data was restored");
    expect(storage.applications).toEqual([existingApplication]);
    vi.unstubAllGlobals();
  });
  it("reports incomplete recovery when the Chrome storage snapshot cannot be restored",async()=>{
    const existingApplication={id:"app-old",company:"Existing Inc",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const storage:Record<string,unknown>={profiles:[],applications:[existingApplication]};
    let writes=0;
    vi.stubGlobal("chrome",{storage:{local:{
      get:async()=>({...storage}),
      set:async(values:Record<string,unknown>)=>{writes++;if(writes===1){Object.assign(storage,values);throw Error("partial primary write");}if(writes===2)throw Error("recovery write failed");Object.assign(storage,values);},
      remove:async()=>{},
    }}});
    const backup={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[]},metadata:{categories:["applications"],schemaVersion:1}} as Backup;
    await expect(importBackup(backup,"replace")).rejects.toThrow("Recovery was incomplete: Chrome storage recovery could not be verified");
    vi.unstubAllGlobals();
  });
  it("makes repeated merges idempotent and replacement stays inside selected categories",async()=>{
    const profile=blankProfile();
    const existingApplication={id:"app-old",company:"Existing Inc",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const incomingApplication={id:"app-new",company:"New Inc",position:"Designer",url:"",appliedDate:"2026-02-01",status:"Applied",resume:"",notes:""};
    const storage:Record<string,unknown>={profiles:[profile],activeProfileId:profile.id,applications:[existingApplication],"easyapply.answer-library":[]};
    vi.stubGlobal("chrome",{storage:{local:{get:async()=>({...storage}),set:async(values:Record<string,unknown>)=>Object.assign(storage,values),remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];}}}});
    const backup={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[incomingApplication]},metadata:{categories:["applications"],schemaVersion:1}} as Backup;
    expect(await previewBackupImport(backup,"merge")).toMatchObject({applications:{add:1,update:0,retain:1,remove:0}});
    await importBackup(backup,"merge");
    expect(await previewBackupImport(backup,"merge")).toMatchObject({applications:{add:0,update:0,retain:2,remove:0}});
    await importBackup(backup,"merge");
    expect(storage.applications).toEqual([existingApplication,incomingApplication]);
    const partialReplace={...backup,data:{applications:[]}} as Backup;
    await importBackup(partialReplace,"replace");
    expect(storage.applications).toEqual([]);
    expect(storage.profiles).toEqual([profile]);
    expect(storage["easyapply.answer-library"]).toEqual([]);
    vi.unstubAllGlobals();
  });

  it("replaces only the included Answer Library category and previews repeated imports accurately",async()=>{
    const oldAnswer={id:"old-answer",question:"Old question?",answer:"Old answer",category:"general",tags:[],roleTypes:[],favorite:false,usageCount:0,createdAt:1,updatedAt:1};
    const incoming={id:"new-answer",question:"New question?",answer:"New answer",category:"general",tags:[],roleTypes:[],favorite:false,usageCount:0,createdAt:2,updatedAt:2};
    const profile=blankProfile();
    const existingApplication={id:"keep-app",company:"Keep Inc",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const storage:Record<string,unknown>={profiles:[profile],activeProfileId:profile.id,applications:[existingApplication],"easyapply.answer-library":[oldAnswer]};
    vi.stubGlobal("chrome",{storage:{local:{get:async()=>({...storage}),set:async(values:Record<string,unknown>)=>Object.assign(storage,values),remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];}}}});
    const backup={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{answerLibrary:[incoming]},metadata:{categories:["answerLibrary"],schemaVersion:1}} as unknown as Backup;
    expect(await previewBackupImport(backup,"replace")).toMatchObject({answerLibrary:{add:1,update:0,retain:0,remove:1}});
    await importBackup(backup,"replace");
    expect(storage["easyapply.answer-library"]).toEqual([savedAnswerSchema.parse(incoming)]);
    expect(storage.profiles).toEqual([profile]);
    expect(storage.applications).toEqual([existingApplication]);
    expect(await previewBackupImport(backup,"replace")).toMatchObject({answerLibrary:{add:0,update:0,retain:1,remove:0}});
    vi.unstubAllGlobals();
  });

  it("does not export credential or identity-vault storage keys",async()=>{
    const profile={...blankProfile(),id:"p1"};
    const secret="synthetic-never-export-this";
    const storage:Record<string,unknown>={profiles:[profile],applications:[],activeProfileId:"p1",["vault:p1"]:{ciphertext:secret},["easyapply.accounts.vault"]:{password:secret},["easyapply.ai.groq-key"]:secret,["easyapply.session-token"]:secret};
    vi.stubGlobal("chrome",{storage:{local:{get:async(keys:unknown)=>{
      if(keys===null) return {...storage};
      const names=Array.isArray(keys)?keys:[keys];
      return Object.fromEntries(names.filter(key=>typeof key==="string").map(key=>[key,storage[String(key)]]));
    }}}});
    const backup=await createBackup();
    expect(JSON.stringify(backup)).not.toContain(secret);
    expect(Object.keys(backup.data)).toEqual(backup.metadata.categories);
    vi.unstubAllGlobals();
  });

  it("exports and restores both profile-scoped learning preferences",async()=>{
    const profile={...blankProfile(),id:"p1"};
    const storage:Record<string,unknown>={profiles:[profile],activeProfileId:"p1","easyapply.learning:p1":true,"easyapply.learned-autofill:p1":true};
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(key=>typeof key==="string").map(key=>[key,storage[String(key)]]));
      },
      set:async(values:Record<string,unknown>)=>Object.assign(storage,values),
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup=await createBackup(["profiles","learningPreferences"]);
    expect(backup.formatVersion).toBe(2);
    expect(backup.data.learningPreferences).toEqual({p1:{autoLearn:true,preselectVerified:true}});
    delete storage["easyapply.learning:p1"];
    delete storage["easyapply.learned-autofill:p1"];
    await importBackup(backup,"replace");
    expect(storage["easyapply.learning:p1"]).toBe(true);
    expect(storage["easyapply.learned-autofill:p1"]).toBe(true);
    vi.unstubAllGlobals();
  });

  it("imports version-1 learning preferences and preserves an omitted preselection setting",async()=>{
    const profile={...blankProfile(),id:"p1"};
    const storage:Record<string,unknown>={profiles:[profile],"easyapply.learned-autofill:p1":true};
    vi.stubGlobal("chrome",{storage:{local:{get:async()=>({...storage}),set:async(values:Record<string,unknown>)=>Object.assign(storage,values),remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];}}}});
    const legacy={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{learningPreferences:{p1:true}},metadata:{categories:["learningPreferences"],schemaVersion:1}} as Backup;
    expect((await parseBackup(file(legacy))).formatVersion).toBe(1);
    await importBackup(legacy,"replace");
    expect(storage["easyapply.learning:p1"]).toBe(true);
    expect(storage["easyapply.learned-autofill:p1"]).toBe(true);
    vi.unstubAllGlobals();
  });

  it("restores resumes even when Chrome storage rollback fails, and reports both recovery outcomes",async()=>{
    const previous={name:"old.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,YQ==",updatedAt:"2026-01-01T00:00:00.000Z"};
    const incoming={name:"new.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,Yg==",updatedAt:"2026-10-09T00:00:00.000Z"};
    resumeStore.items.clear(); resumeStore.failBeforeNames.clear(); resumeStore.failAfterNames.clear(); resumeStore.items.set("p1",previous);
    const storage:Record<string,unknown>={profiles:[{...blankProfile(),id:"p1"}],applications:[{id:"old-app",company:"Old Co",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""}]};
    let writes=0;
    vi.stubGlobal("chrome",{storage:{local:{get:async()=>({...storage}),set:async(values:Record<string,unknown>)=>{writes++;if(writes===1){Object.assign(storage,values);throw Error("primary Chrome write failed");}if(writes===2)throw Error("Chrome rollback failed");Object.assign(storage,values);},remove:async()=>{}}}});
    const backup={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[],resumes:{p1:incoming}},metadata:{categories:["applications","resumes"],schemaVersion:1}} as Backup;
    await expect(importBackup(backup,"replace")).rejects.toThrow("Recovery was incomplete: Chrome storage recovery could not be verified");
    expect(resumeStore.items.get("p1")).toEqual(previous);
    vi.unstubAllGlobals();
  });

  it("reports a resume rollback failure when a failed IndexedDB write changed the stored item",async()=>{
    const previous={name:"old.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,YQ==",updatedAt:"2026-01-01T00:00:00.000Z"};
    const incoming={name:"new.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,Yg==",updatedAt:"2026-10-09T00:00:00.000Z"};
    resumeStore.items.clear(); resumeStore.failBeforeNames.clear(); resumeStore.failAfterNames.clear(); resumeStore.items.set("p1",previous);
    resumeStore.failAfterNames.add("new.txt");
    resumeStore.failBeforeNames.add("old.txt");
    const storage:Record<string,unknown>={profiles:[{...blankProfile(),id:"p1"}],applications:[]};
    vi.stubGlobal("chrome",{storage:{local:{get:async()=>({...storage}),set:async(values:Record<string,unknown>)=>Object.assign(storage,values),remove:async()=>{}}}});
    const backup={app:"easyApply",formatVersion:1,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[],resumes:{p1:incoming}},metadata:{categories:["applications","resumes"],schemaVersion:1}} as Backup;
    await expect(importBackup(backup,"merge")).rejects.toThrow("Recovery was incomplete: Resume recovery could not be verified for profile p1");
    expect(resumeStore.items.get("p1")).toEqual(incoming);
    resumeStore.failBeforeNames.clear(); resumeStore.failAfterNames.clear();
    vi.unstubAllGlobals();
  });

  it("rejects corrupted base64 resume payloads with a clear validation error",async()=>{
    const profile={...blankProfile(),id:"p1"};
    const corrupted={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{profiles:[profile],resumes:{p1:{name:"bad.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,!!!notbase64!!!",updatedAt:"2026-10-09T00:00:00.000Z"}}},metadata:{categories:["profiles","resumes"],schemaVersion:2}};
    await expect(parseBackup(file(corrupted))).rejects.toThrow("data");
  });

  it("deduplicates Answer Library questions using questionKey and preserves displaced answers in history",async()=>{
    const profile=blankProfile();
    const oldAnswer={id:"old-id",question:"Why do you want this role?",answer:"Existing detailed answer",category:"general",tags:[],roleTypes:[],favorite:false,usageCount:1,createdAt:1,updatedAt:1};
    const incomingAnswer={id:"new-id",question:"why   do you want   this role",answer:"Imported updated answer",category:"general",tags:[],roleTypes:[],favorite:false,usageCount:0,createdAt:2,updatedAt:2};
    const storage:Record<string,unknown>={profiles:[profile],activeProfileId:profile.id,"easyapply.answer-library":[oldAnswer]};
    vi.stubGlobal("chrome",{storage:{local:{get:async()=>({...storage}),set:async(values:Record<string,unknown>)=>Object.assign(storage,values),remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];}}}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{answerLibrary:[incomingAnswer]},metadata:{categories:["answerLibrary"],schemaVersion:2}} as unknown as Backup;
    await importBackup(backup,"merge");
    const saved=storage["easyapply.answer-library"] as Array<{id:string;answer:string;previousAnswers:string[]}>;
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe("new-id");
    expect(saved[0].answer).toBe("Imported updated answer");
    expect(saved[0].previousAnswers).toContain("Existing detailed answer");
    vi.unstubAllGlobals();
  });

  it("restores existing user data when Chrome storage throws a quota error during import",async()=>{
    const profile={...blankProfile(),id:"p1"};
    const oldApplication={id:"keep-app",company:"Safe Inc",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const newApplication={id:"huge-app",company:"Too Big Inc",position:"Engineer",url:"",appliedDate:"2026-02-01",status:"Applied",resume:"",notes:"x".repeat(500)};
    const storage:Record<string,unknown>={profiles:[profile],activeProfileId:"p1",applications:[oldApplication]};
    let quotaHit=false;
    vi.stubGlobal("chrome",{storage:{local:{
      get:async()=>({...storage}),
      set:async(values:Record<string,unknown>)=>{
        if(!quotaHit && Array.isArray(values.applications) && values.applications.length>1) {
          quotaHit=true;
          throw Error("QUOTA_BYTES quota exceeded");
        }
        Object.assign(storage,values);
      },
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[newApplication]},metadata:{categories:["applications"],schemaVersion:2}} as Backup;
    await expect(importBackup(backup,"merge")).rejects.toThrow("Previous data was restored: QUOTA_BYTES quota exceeded");
    expect(storage.applications).toEqual([oldApplication]);
    vi.unstubAllGlobals();
  });

  it("serializes concurrent backup imports and profile edits in canonical Web Lock order",async()=>{
    const acquired:string[]=[];
    const chains=new Map<string,Promise<unknown>>();
    const activeByCaller=new Set<string>();
    const fakeLocks={
      request:async<T>(name:string,cb:()=>Promise<T>):Promise<T>=>{
        const prev=chains.get(name)??Promise.resolve();
        let release!:()=>void;
        const gate=new Promise<void>(resolve=>{release=resolve;});
        chains.set(name,prev.then(()=>gate));
        await prev;
        if(activeByCaller.has(name)) throw Error(`Lock mutual exclusion violated on ${name}`);
        activeByCaller.add(name);
        acquired.push(name);
        try { return await cb(); }
        finally { activeByCaller.delete(name); release(); }
      },
    };
    const p1={...blankProfile("One"),id:"p1"};
    const p2={...blankProfile("Two"),id:"p2"};
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1",applications:[],"easyapply.answer-library":[],"custom:p1":[]};
    vi.stubGlobal("navigator",{locks:fakeLocks});
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        await new Promise(resolve=>setTimeout(resolve,5));
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>{await new Promise(resolve=>setTimeout(resolve,5));Object.assign(storage,values);},
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{profiles:[p2],activeProfileId:"p2"},metadata:{categories:["profiles","activeProfileId"],schemaVersion:2}} as Backup;
    const importPromise=importBackup(backup,"merge");
    // Wait one tick so importBackup is actively mid-flight holding locks during async storage I/O.
    await new Promise(resolve=>setTimeout(resolve,2));
    const switchPromise=saveActiveProfile("p2");
    const patchPromise=patchProfileValues(p2,{fullName:"Concurrent Edit"});
    await Promise.all([importPromise,switchPromise,patchPromise]);
    expect(acquired.slice(0,6)).toEqual([
      "easyapply-backup-import",
      "easyapply-field-memory",
      "easyapply-applications",
      "easyapply-answer-library",
      "easyApply-custom:p1",
      "easyApply-custom:p2",
    ]);
    expect(storage.activeProfileId).toBe("p2");
    const savedProfiles=storage.profiles as Array<{id:string;values:{fullName:string}}>;
    expect(savedProfiles.find(p=>p.id==="p2")?.values.fullName).toBe("Concurrent Edit");
    vi.unstubAllGlobals();
  });

  it("rejects stale expectedPreview when a profile or tracker record changes concurrently after preview",async()=>{
    const p1={...blankProfile("One"),id:"p1"};
    const appOld={id:"app-1",company:"Original Co",position:"Engineer",url:"https://example.invalid/job/1",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const appIncoming={id:"app-2",company:"Backup Co",position:"Engineer",url:"https://example.invalid/job/2",appliedDate:"2026-02-01",status:"Applied",resume:"",notes:""};
    const appConcurrent={id:"app-3",company:"Concurrent Co",position:"Designer",url:"https://example.invalid/job/3",appliedDate:"2026-03-01",status:"Applied",resume:"",notes:""};
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1",applications:[appOld]};
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>Object.assign(storage,values),
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[appIncoming]},metadata:{categories:["applications"],schemaVersion:2}} as Backup;
    const preview=await previewBackupImport(backup,"merge");
    await recordApplication(appConcurrent);
    await expect(importBackup(backup,"merge",{expectedPreview:preview})).rejects.toThrow("changed in another window");
    // Concurrent record is preserved and backup was not silently applied.
    expect(storage.applications).toEqual([appConcurrent,appOld]);
    vi.unstubAllGlobals();
  });

  it("rolls back Chrome storage and earlier resumes when a multi-resume import is interrupted mid-write",async()=>{
    const p1={...blankProfile("One"),id:"p1"};
    const p2={...blankProfile("Two"),id:"p2"};
    const prev1={name:"prev1.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,MQ==",updatedAt:"2026-01-01T00:00:00.000Z"};
    const prev2={name:"prev2.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,Mg==",updatedAt:"2026-01-01T00:00:00.000Z"};
    const next1={name:"next1.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,Mw==",updatedAt:"2026-10-09T00:00:00.000Z"};
    const next2={name:"new.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,NA==",updatedAt:"2026-10-09T00:00:00.000Z"};
    const oldApp={id:"app-keep",company:"Keep Co",position:"SWE",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    resumeStore.items.clear(); resumeStore.failBeforeNames.clear(); resumeStore.failAfterNames.clear();
    resumeStore.items.set("p1",prev1);
    resumeStore.items.set("p2",prev2);
    const storage:Record<string,unknown>={profiles:[p1,p2],activeProfileId:"p1",applications:[oldApp]};
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>Object.assign(storage,values),
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[],resumes:{p1:next1,p2:next2}},metadata:{categories:["applications","resumes"],schemaVersion:2}} as Backup;
    await expect(importBackup(backup,"replace")).rejects.toThrow("Previous data was restored");
    expect(storage.applications).toEqual([oldApp]);
    expect(resumeStore.items.get("p1")).toEqual(prev1);
    expect(resumeStore.items.get("p2")).toEqual(prev2);
    vi.unstubAllGlobals();
  });

  it("does not rewrite untouched newer resumes on rollback during merge",async()=>{
    const p1={...blankProfile("One"),id:"p1"};
    const newerExisting={name:"newer.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,QQ==",updatedAt:"2026-12-01T00:00:00.000Z"};
    const olderIncoming={name:"older.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,Qg==",updatedAt:"2026-01-01T00:00:00.000Z"};
    resumeStore.items.clear(); resumeStore.failBeforeNames.clear(); resumeStore.failAfterNames.clear();
    resumeStore.items.set("p1",newerExisting);
    // If rollback tried to rewrite newerExisting, it would throw and report incomplete recovery.
    resumeStore.failBeforeNames.add("newer.txt");
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1",applications:[]};
    let failed=false;
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>{
        if(!failed && "applications" in values){failed=true;throw Error("simulated write failure");}
        Object.assign(storage,values);
      },
      remove:async()=>{},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[],resumes:{p1:olderIncoming}},metadata:{categories:["applications","resumes"],schemaVersion:2}} as Backup;
    await expect(importBackup(backup,"merge")).rejects.toThrow("Previous data was restored");
    expect(resumeStore.items.get("p1")).toEqual(newerExisting);
    resumeStore.failBeforeNames.clear();
    vi.unstubAllGlobals();
  });

  it("serializes concurrent tracker writes alongside backup import without losing data",async()=>{
    const p1={...blankProfile("One"),id:"p1"};
    const app1={id:"app-1",company:"Alpha",position:"SWE",url:"https://example.invalid/1",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const app2={id:"app-2",company:"Beta",position:"SWE",url:"https://example.invalid/2",appliedDate:"2026-01-02",status:"Applied",resume:"",notes:""};
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1",applications:[]};
    vi.stubGlobal("navigator",{});
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        await new Promise(resolve=>setTimeout(resolve,4));
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>{await new Promise(resolve=>setTimeout(resolve,4));Object.assign(storage,values);},
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[app1]},metadata:{categories:["applications"],schemaVersion:2}} as Backup;
    await Promise.all([importBackup(backup,"merge"),recordApplication(app2)]);
    const saved=storage.applications as Array<{id:string}>;
    expect(saved.map(row=>row.id).sort()).toEqual(["app-1","app-2"]);
    vi.unstubAllGlobals();
  });

  it("rejects corrupted metadata schemaVersion and unknown profile properties",async()=>{
    await expect(parseBackup(file({...empty,metadata:{...empty.metadata,schemaVersion:99}}))).rejects.toThrow("schema version");
    const badProfile={...blankProfile(),unexpected:"injected"};
    await expect(parseBackup(file({...empty,data:{...empty.data,profiles:[badProfile]}}))).rejects.toThrow("unsupported fields");
  });

  it("rejects same-count concurrent value-only edits using expectedSnapshot",async()=>{
    const p1={...blankProfile("One"),id:"p1",values:{...blankProfile().values,email:"initial@example.invalid"}};
    const incoming={...p1,values:{...p1.values,email:"backup@example.invalid"}};
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1",applications:[]};
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>Object.assign(storage,values),
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{profiles:[incoming]},metadata:{categories:["profiles"],schemaVersion:2}} as Backup;
    const { preview, snapshotToken }=await previewBackupImportWithSnapshot(backup,"merge");
    expect(preview.profiles).toEqual({add:0,update:1,retain:0,remove:0});
    // Another window edits the exact same profile email; update count stays 1!
    await patchProfileValues(p1,{email:"concurrent@example.invalid"});
    await expect(importBackup(backup,"merge",{expectedPreview:preview,expectedSnapshot:snapshotToken})).rejects.toThrow("changed in another window");
    expect((storage.profiles as Array<typeof p1>)[0].values.email).toBe("concurrent@example.invalid");
    vi.unstubAllGlobals();
  });

  it("acquires canonical locks during previewBackupImportWithSnapshot",async()=>{
    const acquired:string[]=[];
    vi.stubGlobal("navigator",{locks:{request:async<T>(name:string,cb:()=>Promise<T>)=>{acquired.push(name);return cb();}}});
    const p1={...blankProfile("One"),id:"p1"};
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1",applications:[],"easyapply.answer-library":[],"custom:p1":[]};
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{profiles:[p1],applications:[],answerLibrary:[],customEntries:{p1:[]},resumes:{}},metadata:{categories:["profiles","applications","answerLibrary","customEntries","resumes"],schemaVersion:2}} as Backup;
    await previewBackupImportWithSnapshot(backup,"merge");
    expect(acquired).toEqual([
      "easyapply-field-memory",
      "easyapply-applications",
      "easyapply-answer-library",
      "easyApply-custom:p1",
      "easyapply-resumes",
    ]);
    vi.unstubAllGlobals();
  });

  it("rolls back Chrome storage and keeps existing resumes when IndexedDB resume deletion fails",async()=>{
    const p1={...blankProfile("One"),id:"p1"};
    const existingResume={name:"keep.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,Sw==",updatedAt:"2026-01-01T00:00:00.000Z"};
    const existingApp={id:"app-keep",company:"Keep Co",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    resumeStore.items.clear(); resumeStore.failBeforeNames.clear(); resumeStore.failAfterNames.clear(); resumeStore.failDeleteIds.clear();
    resumeStore.items.set("p1",existingResume);
    resumeStore.failDeleteIds.add("p1");
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1",applications:[existingApp]};
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>Object.assign(storage,values),
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[],resumes:{}},metadata:{categories:["applications","resumes"],schemaVersion:2}} as Backup;
    await expect(importBackup(backup,"replace")).rejects.toThrow("Previous data was restored");
    expect(storage.applications).toEqual([existingApp]);
    expect(resumeStore.items.get("p1")).toEqual(existingResume);
    resumeStore.failDeleteIds.clear();
    vi.unstubAllGlobals();
  });

  it("rejects linked customEntries, learningPreferences, or resumes for a missing profile",async()=>{
    const storage:Record<string,unknown>={profiles:[],activeProfileId:""};
    const set=vi.fn();
    vi.stubGlobal("chrome",{storage:{local:{
      get:async()=>({...storage}),
      set,
      remove:async()=>{},
    }}});
    const orphanResume={name:"orphan.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,bw==",updatedAt:"2026-01-01T00:00:00.000Z"};
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{resumes:{missing:orphanResume}},metadata:{categories:["resumes"],schemaVersion:2}} as Backup;
    await expect(importBackup(backup,"merge")).rejects.toThrow("missing profile missing");
    expect(set).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("rolls back Chrome storage when Chrome storage removal fails during replace import",async()=>{
    const p1={...blankProfile("One"),id:"p1"};
    const oldEntry={id:"11111111-1111-4111-8111-111111111111",title:"Keep note",value:"https://keep.example.invalid"};
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1","custom:p1":[oldEntry],"custom:p2":[oldEntry]};
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>Object.assign(storage,values),
      remove:async()=>{throw Error("simulated Chrome storage remove failure");},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{customEntries:{p1:[]}},metadata:{categories:["customEntries"],schemaVersion:2}} as Backup;
    await expect(importBackup(backup,"replace")).rejects.toThrow("Previous data was restored: simulated Chrome storage remove failure");
    expect(storage["custom:p1"]).toEqual([oldEntry]);
    expect(storage["custom:p2"]).toEqual([oldEntry]);
    vi.unstubAllGlobals();
  });

  it("detects concurrent Answer Library and resume changes between preview and commit via expectedSnapshot",async()=>{
    const p1={...blankProfile("One"),id:"p1"};
    const ans1={id:"a1",question:"Favorite project?",answer:"Initial",category:"general",tags:[],roleTypes:[],favorite:false,usageCount:0,createdAt:1,updatedAt:1};
    const r1={name:"r1.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,QQ==",updatedAt:"2026-01-01T00:00:00.000Z"};
    const r2={name:"r2.txt",size:1,type:"text/plain",dataBase64:"data:text/plain;base64,Qg==",updatedAt:"2026-06-01T00:00:00.000Z"};
    resumeStore.items.clear(); resumeStore.failBeforeNames.clear(); resumeStore.failAfterNames.clear(); resumeStore.failDeleteIds.clear();
    resumeStore.items.set("p1",r1);
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1","easyapply.answer-library":[ans1]};
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>Object.assign(storage,values),
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const ansBackup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{answerLibrary:[{...ans1,answer:"From backup"}]},metadata:{categories:["answerLibrary"],schemaVersion:2}} as unknown as Backup;
    const snap1=await previewBackupImportWithSnapshot(ansBackup,"merge");
    storage["easyapply.answer-library"]=[{...ans1,answer:"Concurrent edit"}];
    await expect(importBackup(ansBackup,"merge",{expectedPreview:snap1.preview,expectedSnapshot:snap1.snapshotToken})).rejects.toThrow("changed in another window");

    const resBackup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{resumes:{p1:r2}},metadata:{categories:["resumes"],schemaVersion:2}} as Backup;
    const snap2=await previewBackupImportWithSnapshot(resBackup,"merge");
    resumeStore.items.set("p1",{...r1,updatedAt:"2026-03-01T00:00:00.000Z"});
    await expect(importBackup(resBackup,"merge",{expectedPreview:snap2.preview,expectedSnapshot:snap2.snapshotToken})).rejects.toThrow("changed in another window");
    vi.unstubAllGlobals();
  });

  it("serializes two simultaneous backup imports without losing unrelated records",async()=>{
    const p1={...blankProfile("One"),id:"p1"};
    const appA={id:"app-a",company:"Alpha",position:"SWE",url:"https://example.invalid/a",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const appB={id:"app-b",company:"Beta",position:"SWE",url:"https://example.invalid/b",appliedDate:"2026-01-02",status:"Applied",resume:"",notes:""};
    const storage:Record<string,unknown>={profiles:[p1],activeProfileId:"p1",applications:[]};
    vi.stubGlobal("navigator",{});
    vi.stubGlobal("chrome",{storage:{local:{
      get:async(keys:unknown)=>{
        await new Promise(resolve=>setTimeout(resolve,4));
        if(keys===null) return {...storage};
        const names=Array.isArray(keys)?keys:[keys];
        return Object.fromEntries(names.filter(k=>typeof k==="string").map(k=>[String(k),storage[String(k)]]));
      },
      set:async(values:Record<string,unknown>)=>{await new Promise(resolve=>setTimeout(resolve,4));Object.assign(storage,values);},
      remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys]) delete storage[key];},
    }}});
    const backupA={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[appA]},metadata:{categories:["applications"],schemaVersion:2}} as Backup;
    const backupB={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[appB]},metadata:{categories:["applications"],schemaVersion:2}} as Backup;
    await Promise.all([importBackup(backupA,"merge"),importBackup(backupB,"merge")]);
    const saved=storage.applications as Array<{id:string}>;
    expect(saved.map(row=>row.id).sort()).toEqual(["app-a","app-b"]);
    vi.unstubAllGlobals();
  });

  it("reports incomplete recovery when read-back verification fails after rollback",async()=>{
    const appOld={id:"old-app",company:"Old Co",position:"Engineer",url:"",appliedDate:"2026-01-01",status:"Applied",resume:"",notes:""};
    const storage:Record<string,unknown>={profiles:[],applications:[appOld]};
    let reads=0;
    vi.stubGlobal("chrome",{storage:{local:{
      get:async()=>{reads++;if(reads>=3) return {applications:[]}; return {...storage};},
      set:async(values:Record<string,unknown>)=>{Object.assign(storage,values);throw Error("simulated write failure");},
      remove:async()=>{},
    }}});
    const backup={app:"easyApply",formatVersion:2,exportedAt:"2026-10-09T00:00:00.000Z",data:{applications:[]},metadata:{categories:["applications"],schemaVersion:2}} as Backup;
    await expect(importBackup(backup,"replace")).rejects.toThrow("Recovery was incomplete");
    vi.unstubAllGlobals();
  });
});
