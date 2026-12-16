import { questionKey, sensitiveMemoryQuestion } from "./field-memory";
import { getAnswerLibrary, type SavedAnswer } from "./answer-library";

export interface AnswerMatch {
  answer: SavedAnswer;
  score: number;
  reasons: string[];
}

const stopWords = new Set("a an the is are am do does did you your we our to for of in on and or why what how tell me about can could would should have has had this that with describe explain".split(" "));
function tokens(value: string) {
  return new Set(questionKey(value).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(token => token && !stopWords.has(token)));
}

export function questionSimilarity(a: string, b: string) {
  const left = tokens(a);
  const right = tokens(b);
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection++;
  return intersection / new Set([...left, ...right]).size;
}

function hasConflict(question: string, candidate: string): boolean {
  const qNorm = questionKey(question);
  const cNorm = questionKey(candidate);
  const qNums = qNorm.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  const cNums = cNorm.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  if (qNums.length && cNums.length && qNums.join(",") !== cNums.join(",")) return true;
  const modes = [/\bremote\b/, /\b(?:onsite|on site)\b/, /\bhybrid\b/];
  const qMode = modes.findIndex(rx => rx.test(qNorm));
  const cMode = modes.findIndex(rx => rx.test(cNorm));
  if (qMode !== -1 && cMode !== -1 && qMode !== cMode) return true;
  return false;
}

export function findDuplicateAnswers(library: SavedAnswer[]): SavedAnswer[][] {
  const groups = new Map<string, SavedAnswer[]>();
  for (const answer of library) {
    const key = questionKey(answer.question);
    const list = groups.get(key) ?? [];
    list.push(answer);
    groups.set(key, list);
  }
  return [...groups.values()].filter(group => group.length > 1);
}

export function rankAnswerMatches(question: string, library: SavedAnswer[], role?: string, limit = 5): AnswerMatch[] {
  if (question.trim().length < 3 || question.length > 300 || sensitiveMemoryQuestion(question)) return [];
  const roleKey = role ? questionKey(role) : "";
  const askKey = questionKey(question);
  return library.map(answer => {
    const exactVariant = answer.questionVariants.some(variant => questionKey(variant) === askKey);
    const similarity = Math.max(questionSimilarity(question, answer.question), ...answer.questionVariants.map(variant => questionSimilarity(question, variant)));
    const rejectedSimilarity = Math.max(0, ...answer.rejectedQuestions.map(variant => questionSimilarity(question, variant)));
    if (rejectedSimilarity >= 0.8) return null;
    if (!exactVariant && hasConflict(question, answer.question)) return null;
    // Require minimum lexical overlap unless the user explicitly approved a variant.
    if (!exactVariant && similarity < 0.45) return null;
    const reasons: string[] = [];
    let score = similarity;
    if (exactVariant) { score = Math.max(score, 1); reasons.push("Approved question variant"); }
    if (roleKey && answer.roleTypes.some(value => questionKey(value) === roleKey)) { score += 0.15; reasons.push("Role match"); }
    if (answer.favorite) { score += 0.03; reasons.push("Favorite"); }
    // Prior use is not evidence that an answer was correct; only explicit
    // question variants, role fit, favorites, and confidence affect ranking.
    if (rejectedSimilarity >= 0.5) score -= rejectedSimilarity * 0.5;
    score *= answer.confidence;
    if (similarity >= 0.8) reasons.push("Similar question");
    return { answer, score: Math.min(score, 1), reasons };
  }).filter((match): match is AnswerMatch => !!match && match.score >= 0.55).sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(limit, 5)));
}

export async function findAnswerMatches(question: string, role?: string, limit = 5): Promise<AnswerMatch[]> {
  const library = await getAnswerLibrary();
  return rankAnswerMatches(question, library, role, limit);
}
