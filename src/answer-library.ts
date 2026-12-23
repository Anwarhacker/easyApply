import { z } from "zod";
import { memoryAnswerSchema, questionKey, sensitiveMemoryQuestion } from "./field-memory";
import { withLock } from "./locks";

export const answerCategorySchema = z.enum(["hr", "technical", "behavioral", "project", "general"]);
export const answerFieldTypeSchema = z.enum(["unknown", "text", "textarea", "select", "radio", "checkbox", "number", "date", "email", "telephone", "combobox", "custom"]);
export const answerSourceSchema = z.enum(["manual", "learned", "imported", "profile"]);
export const answerVerificationSchema = z.enum(["unverified", "user-approved", "verified"]);
const rejectedQuestionSchema = z.string().trim().min(3).max(300).refine(value => !sensitiveMemoryQuestion(value));
export const savedAnswerSchema = z.object({
  id: z.string().min(1).max(100),
  question: z.string().trim().min(3).max(300).refine(value => !sensitiveMemoryQuestion(value), "Sensitive or legal questions cannot be saved in the Answer Library."),
  answer: memoryAnswerSchema,
  previousAnswers: z.array(memoryAnswerSchema).max(10).default([]),
  category: answerCategorySchema,
  tags: z.array(z.string().trim().min(1).max(50)).max(20),
  roleTypes: z.array(z.string().trim().min(1).max(100)).max(20),
  favorite: z.boolean(),
  usageCount: z.number().int().min(0),
  createdAt: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
  questionVariants: z.array(z.string().trim().min(3).max(300).refine(value => !sensitiveMemoryQuestion(value))).max(20).default([]),
  fieldType: answerFieldTypeSchema.default("unknown"),
  source: answerSourceSchema.default("manual"),
  confidence: z.number().min(0).max(1).default(1),
  verification: answerVerificationSchema.default("user-approved"),
  suggestedCount: z.number().int().min(0).default(0),
  acceptedCount: z.number().int().min(0).default(0),
  rejectedCount: z.number().int().min(0).default(0),
  rejectedQuestions: z.array(rejectedQuestionSchema).max(100).default([]),
  successfulUseCount: z.number().int().min(0).default(0),
  lastUsedAt: z.number().int().positive().optional(),
  siteContexts: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
});
export type SavedAnswer = z.infer<typeof savedAnswerSchema>;
type NewAnswerFields = Pick<SavedAnswer, "question" | "answer" | "category" | "tags" | "roleTypes" | "favorite">;
type LearningFields = Partial<Pick<SavedAnswer, "questionVariants" | "fieldType" | "source" | "confidence" | "verification" | "previousAnswers" | "siteContexts">>;
export type NewSavedAnswer = NewAnswerFields & LearningFields;
export type SavedAnswerUpdate = Partial<NewAnswerFields & LearningFields>;

const librarySchema = z.array(savedAnswerSchema).max(500);
const storageKey = "easyapply.answer-library";

export async function getAnswerLibrary(): Promise<SavedAnswer[]> {
  const stored = (await chrome.storage.local.get(storageKey))[storageKey];
  const parsed = librarySchema.safeParse(stored ?? []);
  if (!parsed.success) throw Error("The Answer Library could not be validated. It has not been changed; keep the stored data for recovery.");
  return parsed.data;
}

async function updateLibrary(change: (library: SavedAnswer[]) => SavedAnswer[], extraStorageWrites: Record<string, unknown> = {}) {
  return withLock("easyapply-answer-library", async () => {
    const current = await getAnswerLibrary();
    const next = librarySchema.parse(change(current));
    await chrome.storage.local.set({ ...extraStorageWrites, [storageKey]: next });
    return next;
  });
}

export async function saveAnswer(input: NewSavedAnswer): Promise<SavedAnswer> {
  const now = Date.now();
  const answer = savedAnswerSchema.parse({ ...input, id: crypto.randomUUID(), usageCount: 0, createdAt: now, updatedAt: now });
  await updateLibrary(library => {
    if (library.length >= 500) throw Error("The Answer Library is full. Remove an answer before adding another.");
    if (library.some(item => questionKey(item.question) === questionKey(answer.question))) throw Error("An answer for this question already exists. Edit the existing entry instead.");
    return [...library, answer];
  });
  return answer;
}

/** Save a learned answer once, updating a matching library question atomically. */
export async function saveOrUpdateLearnedAnswer(input: NewSavedAnswer, extraStorageWrites: Record<string, unknown> = {}): Promise<SavedAnswer> {
  const now = Date.now();
  return updateLibrary(library => {
    const matches = library.filter(item => questionKey(item.question) === questionKey(input.question));
    if (matches.length > 1) throw Error("More than one saved answer matches this question. Resolve duplicates in the Answer Library first.");
    if (matches[0]) {
      const current = matches[0];
      const previousAnswers = [...new Set([
        ...current.previousAnswers,
        ...(input.previousAnswers ?? []),
        ...(current.answer === input.answer ? [] : [current.answer]),
      ])].slice(-10);
      const updated = savedAnswerSchema.parse({
        ...current,
        answer: input.answer,
        previousAnswers,
        fieldType: input.fieldType ?? current.fieldType,
        source: "learned",
        verification: "user-approved",
        roleTypes: [...new Set([...current.roleTypes, ...input.roleTypes])].slice(0, 20),
        updatedAt: now,
      });
      return library.map(item => item.id === current.id ? updated : item);
    }
    if (library.length >= 500) throw Error("The Answer Library is full. Remove an answer before adding another.");
    const answer = savedAnswerSchema.parse({ ...input, id: crypto.randomUUID(), usageCount: 0, createdAt: now, updatedAt: now });
    return [...library, answer];
  }, extraStorageWrites).then(library => library.find(item => questionKey(item.question) === questionKey(input.question))!);
}

export async function editAnswer(id: string, updates: SavedAnswerUpdate) {
  const cleanUpdates = Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== undefined));
  return updateLibrary(library => {
    const current = library.find(answer => answer.id === id);
    if (!current) throw Error("This answer was removed in another window. Refresh the library.");
    const next = { ...current, ...cleanUpdates, updatedAt: Date.now() };
    if (library.some(item => item.id !== id && questionKey(item.question) === questionKey(next.question))) throw Error("An answer for this question already exists.");
    return library.map(answer => answer.id === id ? next : answer);
  });
}

export async function deleteAnswer(id: string) {
  return updateLibrary(library => library.filter(answer => answer.id !== id));
}

export async function recordAnswerUsage(id: string) {
  const now = Date.now();
  // A value surviving the page's fill checks confirms only that the control
  // accepted it. It does not validate the answer's truth or correctness.
  return updateLibrary(library => library.map(answer => answer.id === id ? {
    ...answer,
    usageCount: answer.usageCount + 1,
    successfulUseCount: answer.successfulUseCount + 1,
    lastUsedAt: now,
    updatedAt: now,
  } : answer));
}

export async function recordAnswerFeedback(id: string, event: "suggested" | "accepted" | "rejected", question?: string) {
  return updateLibrary(library => library.map(answer => {
    if (answer.id !== id) return answer;
    const next = { ...answer, updatedAt: Date.now() };
    if (event === "suggested") next.suggestedCount++;
    if (event === "accepted") next.acceptedCount++;
    if (event === "rejected") {
      next.rejectedCount++;
      const safeQuestion = rejectedQuestionSchema.safeParse(question);
      if (safeQuestion.success && !next.rejectedQuestions.some(item => questionKey(item) === questionKey(safeQuestion.data))) {
        next.rejectedQuestions = [...next.rejectedQuestions.slice(-99), safeQuestion.data];
      }
    }
    return next;
  }));
}
