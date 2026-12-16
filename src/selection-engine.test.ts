import { describe, expect, it } from "vitest";
import { matchRadioChoice, optionMatchesAnswer } from "./selection-engine";
import { verifyDropdownSelection, readDropdownState } from "./dropdown-state";

describe("selection engine option resolution", () => {
  it("matches radio values and normalized labels", () => {
    const choices = [
      { value: "Y", text: "YES", element: "yes" },
      { value: "N", text: "No", element: "no" },
    ];
    expect(matchRadioChoice("Yes", choices)?.element).toBe("yes");
    expect(matchRadioChoice("  nO  ", choices)?.element).toBe("no");
  });

  it("rejects ambiguous radio labels and never uses disabled choices", () => {
    expect(matchRadioChoice("Other", [
      { value: "x", text: "Other", element: 1 },
      { value: "y", text: "Other", element: 2 },
    ])).toBeNull();
    expect(matchRadioChoice("Yes", [
      { value: "Y", text: "Yes", element: 1, disabled: true },
    ])).toBeNull();
  });

  it("matches radio experience ranges when field context is supplied", () => {
    const choices = [
      { value: "0-3", text: "0-3", element: "r1" },
      { value: "3-5", text: "3-5", element: "r2" },
    ];
    expect(matchRadioChoice("2", choices, "totalExperience")?.element).toBe("r1");
    expect(matchRadioChoice("4", choices, "totalExperience")?.element).toBe("r2");
  });

  it("checks a selected option against the requested answer", () => {
    expect(optionMatchesAnswer("Bachelor of Technology", { value: "ug", text: "Bachelor of Technology" }, "degree")).toBe(true);
    expect(optionMatchesAnswer("Male", { value: "F", text: "Female" }, "gender")).toBe(false);
  });
});

describe("dropdown state verification", () => {
  it("accepts a changed form-facing value and ignores active or selected-option hints by themselves", () => {
    const before = { value: "", text: "Choose", selected: "", activeOption: "" };
    expect(verifyDropdownSelection(before, { value: "IN", text: "India", selected: "", activeOption: "" }, ["India", "IN"])).toBe(true);
    expect(verifyDropdownSelection(before, { ...before, activeOption: "india-option" }, "India")).toBe(false);
    expect(verifyDropdownSelection(before, { ...before, selected: "india-option" }, "India")).toBe(false);
  });

  it("ignores option data-value nodes inside hidden listboxes when reading state", () => {
    const fakeOption = {
      textContent: "Remote",
      getAttribute: () => null,
      closest: (sel: string) => sel.includes("[role='listbox']") ? ({}) : null,
    };
    const fakeDropdown = {
      tagName: "DIV",
      querySelector: () => null,
      querySelectorAll: (sel: string) => sel.includes("[data-value]") ? [fakeOption] : [],
      getAttribute: () => null,
      cloneNode: () => ({ querySelectorAll: () => [], textContent: "" }),
    } as unknown as HTMLElement;
    expect(readDropdownState(fakeDropdown).text).toBe("");
    expect(readDropdownState(fakeDropdown).value).toBe("");
  });
});
