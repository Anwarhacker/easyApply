import { aliases, forbidden } from "./matching";
import { alternateLabels } from "./alternate-labels";
import type { Field } from "./model";

export function labelExamples(field: Field): string[] {
  if (field === "mobile")
    return [
      "Phone number",
      "Mobile number",
      "Contact number",
      "Telephone",
      "Cell phone",
    ];
  if (field === "email") return ["Email", "Email address", "Email ID"];
  if (field === "currentSalary")
    return ["Current salary", "Your current salary", "Current CTC"];
  // Examples are surfaced beside profile fields and should themselves be
  // eligible labels. For example, "consent to background check" is blocked
  // by the protected-field safeguard even though a shorter alias is valid.
  const candidates = [...aliases[field], ...(alternateLabels[field] ?? [])].filter(value => !forbidden(value));
  if (!candidates.length) return [];
  const unique = [...new Set(candidates)].slice(0, 3);
  if (unique.length < 3) unique.push(`your ${unique[0]}`);
  return unique.map((value) => value.charAt(0).toUpperCase() + value.slice(1));
}
