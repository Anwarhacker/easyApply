import { expect, it } from "vitest";
import { scoreField } from "./confidence";

it("scores a meaningful fieldset label after empty signal slots", () => {
  const result = scoreField({
    tag: "input",
    type: "number",
    name: "",
    id: "dob-day",
    placeholder: "",
    ariaLabel: "",
    autocomplete: "",
    labelText: "Day",
    signals: [...Array(12).fill(""), "Date of birth"],
  }, "dob");

  expect(result.confidence).toBeGreaterThanOrEqual(70);
  expect(result.evidence).toContain("Nearby label: Date of birth");
});
