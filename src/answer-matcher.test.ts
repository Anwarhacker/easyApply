import { expect, it } from "vitest";
import { rankAnswerMatches, questionSimilarity } from "./answer-matcher";
import { savedAnswerSchema } from "./answer-library";

const answer = savedAnswerSchema.parse({
  id: "answer-1", question: "Why are you interested in this role?", answer: "I enjoy solving customer problems.",
  category: "behavioral", tags: [], roleTypes: [], favorite: false, usageCount: 0, createdAt: 1, updatedAt: 1,
  questionVariants: ["What interests you about this position?"],
});

it("matches explicitly approved question variants while keeping old records backward compatible", () => {
  const legacy = savedAnswerSchema.parse({id:"legacy",question:"How do you handle feedback?",answer:"I listen and adapt.",category:"behavioral",tags:[],roleTypes:[],favorite:false,usageCount:0,createdAt:1,updatedAt:1});
  expect(legacy.questionVariants).toEqual([]);
  expect(rankAnswerMatches("What interests you about this position?", [answer])[0]?.score).toBe(1);
});

it("marks a rejected similar question unsuitable without hiding the answer from unrelated matches", () => {
  const rejected = savedAnswerSchema.parse({...answer,rejectedQuestions:["Why would you like to work at this company?"]});
  expect(rankAnswerMatches("Why would you like to work at this company?", [rejected])).toEqual([]);
  expect(rankAnswerMatches(answer.question, [rejected])).toHaveLength(1);
});

it("returns multiple plausible answers for review instead of choosing one", () => {
  const other = savedAnswerSchema.parse({...answer,id:"answer-2",question:"Why are you interested in this position?",questionVariants:["Why are you interested in this role?"]});
  expect(questionSimilarity("Why are you interested in this role?", other.question)).toBeGreaterThan(0.3);
  expect(rankAnswerMatches("Why are you interested in this role?", [answer,other])).toHaveLength(2);
});
