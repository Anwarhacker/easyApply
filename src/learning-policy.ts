import type { Match } from "./model";

export function preselectVerifiedLearnedAnswers(matches: Match[], enabled: boolean): Match[] {
  if (!enabled) return matches;
  return matches.map(match => {
    const sorted = [...(match.answerSuggestions ?? [])].sort((a,b) => b.score - a.score);
    const [top, second] = sorted;
    if (!top || top.source !== "learned" || top.verification !== "verified" || top.confidence < 0.9 || top.score < 0.9 || (second && top.score - second.score < 0.15)) return match;
    return { ...match, value: top.value ?? top.answer, answerId: top.id, remembered: true, selected: true, reason: "High-confidence verified answer preselected by your setting. Review before filling." };
  });
}
