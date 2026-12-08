import { expect, it, vi } from "vitest";
import { getAnswerLibrary, recordAnswerFeedback, recordAnswerUsage, saveAnswer, saveOrUpdateLearnedAnswer } from "./answer-library";

const withStorage = async (run: (storage: Record<string, unknown>) => Promise<void>) => {
  const storage: Record<string, unknown> = {"easyapply.answer-library": []};
  vi.stubGlobal("chrome", {storage:{local:{
    get:async (key:string) => ({[key]:storage[key]}),
    set:async (values:Record<string,unknown>) => Object.assign(storage,values),
  }}});
  vi.stubGlobal("navigator", {locks:{request:async (_:string,callback:() => unknown) => callback()}});
  try { await run(storage); } finally { vi.unstubAllGlobals(); }
};

it("migrates a valid version-1 Answer Library row in memory with safe learning defaults", async () => withStorage(async storage => {
  storage["easyapply.answer-library"] = [{id:"legacy",question:"What motivates you?",answer:"Building useful tools.",category:"general",tags:[],roleTypes:[],favorite:false,usageCount:2,createdAt:1,updatedAt:1}];
  const [legacy] = await getAnswerLibrary();
  expect(legacy).toMatchObject({source:"manual",confidence:1,verification:"user-approved",questionVariants:[],successfulUseCount:0});
}));

it("tracks feedback and usage without treating a successful field fill as answer verification", async () => withStorage(async () => {
  const saved = await saveAnswer({question:"How do you work with a team?",answer:"I communicate clearly.",category:"behavioral",tags:[],roleTypes:[],favorite:false,source:"learned",confidence:.8,verification:"user-approved"});
  await recordAnswerFeedback(saved.id,"suggested");
  await recordAnswerFeedback(saved.id,"accepted");
  await recordAnswerFeedback(saved.id,"rejected","How do you collaborate with colleagues?");
  let [current] = await getAnswerLibrary();
  expect(current).toMatchObject({suggestedCount:1,acceptedCount:1,rejectedCount:1,successfulUseCount:0,rejectedQuestions:["How do you collaborate with colleagues?"]});
  await recordAnswerUsage(saved.id);
  [current] = await getAnswerLibrary();
  expect(current).toMatchObject({usageCount:1,successfulUseCount:1,verification:"user-approved",confidence:.8});
  expect(current.lastUsedAt).toBeGreaterThan(0);
}));

it("records rejection feedback even when the page label is unsafe to retain", async () => withStorage(async () => {
  const saved = await saveAnswer({question:"How do you work with a team?",answer:"I communicate clearly.",category:"behavioral",tags:[],roleTypes:[],favorite:false});
  await recordAnswerFeedback(saved.id,"rejected","x".repeat(301));
  const [current] = await getAnswerLibrary();
  expect(current.rejectedCount).toBe(1);
  expect(current.rejectedQuestions).toEqual([]);
}));

it("updates an exact learned answer instead of creating a duplicate and keeps its prior answer", async () => withStorage(async () => {
  const saved = await saveAnswer({question:"Favorite development editor?",answer:"VS Code",category:"general",tags:[],roleTypes:["Engineer"],favorite:false});
  const updated = await saveOrUpdateLearnedAnswer({question:"Favorite development editor?",answer:"Vim",category:"general",tags:["learned"],roleTypes:["Designer"],favorite:false,fieldType:"text",source:"learned",confidence:.8,verification:"user-approved",previousAnswers:["Old editor"]});
  expect(updated.id).toBe(saved.id);
  expect(updated).toMatchObject({answer:"Vim",previousAnswers:["Old editor","VS Code"],source:"learned",roleTypes:["Engineer","Designer"]});
  expect(await getAnswerLibrary()).toHaveLength(1);
}));

it("does not apply related profile writes when a learned answer cannot be saved", async () => withStorage(async storage => {
  storage["easyapply.answer-library"] = Array.from({length:500},(_,index)=>({
    id:`answer-${index}`,question:`Question ${index}?`,answer:"An ordinary saved answer.",category:"general",tags:[],roleTypes:[],favorite:false,usageCount:0,createdAt:1,updatedAt:1,
  }));
  await expect(saveOrUpdateLearnedAnswer({question:"A new question?",answer:"A new answer.",category:"general",tags:["learned"],roleTypes:[],favorite:false},{profiles:[{id:"p1"}]})).rejects.toThrow("Answer Library is full");
  expect(storage.profiles).toBeUndefined();
}));
