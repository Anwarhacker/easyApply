import { normalize } from "./matching";

export interface DropdownState {
  value?: string;
  text?: string;
  selected?: string;
  expanded?: boolean;
  activeOption?: string;
}

function visibleDropdownText(node: HTMLElement): string {
  const copy = node.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[role='listbox'],lyte-drop-box,lyte-drop-body,.lyteDropdownHidden,[hidden],[aria-hidden='true'],script,style,svg,.material-icons,.material-icons-outlined,.material-symbols-outlined,[class*='icon'],[class*='arrow'],[class*='caret'],[class*='indicator'],button[aria-label*='clear' i]").forEach(child => child.remove());
  return copy.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function firstDisplayMatch(root: HTMLElement, selector: string): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>(selector)].find(
    node => !node.closest("[role='listbox'],[role='option'],lyte-drop-box,lyte-drop-body,.lyteDropdownHidden,[hidden],[aria-hidden='true']"),
  );
}

/** Capture the form-facing state exposed by a native or custom dropdown. */
export function readDropdownState(element: HTMLElement, trigger: HTMLElement = element): DropdownState {
  if (typeof HTMLSelectElement !== "undefined" && element instanceof HTMLSelectElement) {
    const option = element.selectedOptions[0];
    return { value: element.value, text: option?.text.trim() ?? "", selected: option ? `${option.index}:${option.value}` : "" };
  }
  const select = element.querySelector("select");
  const option = typeof HTMLSelectElement !== "undefined" && select instanceof HTMLSelectElement ? select.selectedOptions[0] : null;
  const display = firstDisplayMatch(element, "[aria-valuetext],[data-selected-value],[data-value],.lyteDropdownSelection,.mat-mdc-select-value,.mat-select-value-text,.mat-select-value,.p-dropdown-label,.ant-select-selection-item,.select2-selection__rendered,.vs__selected,[data-radix-select-value],.select__single-value,[class*='singleValue'],.selected-value,[class*='selectedValue'],.select-value");
  const input = typeof HTMLInputElement !== "undefined" && element instanceof HTMLInputElement ? element : element.querySelector<HTMLInputElement>("input[role='combobox'],input[aria-autocomplete],input[type='search'],lyte-autocomplete input[type='text'],input[type='text'],input:not([type])");
  const inputValue = input?.value ?? "";
  const componentValue = (element as HTMLElement & { value?: unknown }).value;
  const hiddenValue = element.querySelector<HTMLInputElement>("input[type='hidden']")?.value ?? "";
  const nestedSelected = firstDisplayMatch(element, "[data-selected-value],[data-selected],[lt-prop-selected]");
  const value = element.getAttribute("data-selected-value") ?? element.getAttribute("data-selected") ?? element.getAttribute("data-value") ?? element.getAttribute("value") ?? element.getAttribute("lt-prop-selected") ?? trigger.getAttribute("data-selected-value") ?? trigger.getAttribute("data-value") ?? nestedSelected?.getAttribute("data-selected-value") ?? nestedSelected?.getAttribute("data-selected") ?? nestedSelected?.getAttribute("lt-prop-selected") ?? (hiddenValue || inputValue || (typeof componentValue === "string" ? componentValue : ""));
  const resolvedTrigger = trigger === element
    ? (element.querySelector<HTMLElement>("lyte-drop-button,.lyteDummyEventContainer,[role='combobox'],[aria-haspopup='listbox']") ?? element)
    : trigger;
  const ownText = visibleDropdownText(resolvedTrigger);
  const text = display?.getAttribute("aria-valuetext")?.trim() || display?.textContent?.trim() || trigger.getAttribute("aria-valuetext")?.trim() || ownText || "";
  return {
    value: value.trim(),
    text,
    selected: option ? `${option.index}:${option.value}` : element.getAttribute("data-selected-value") ?? element.getAttribute("lt-prop-selected") ?? "",
    expanded: trigger.getAttribute("aria-expanded") === null ? undefined : trigger.getAttribute("aria-expanded") === "true",
    activeOption: trigger.getAttribute("aria-activedescendant") || undefined,
  };
}

/** Require a changed, form-facing value that safely resolves to the expected answer. */
export function verifyDropdownSelection(before: DropdownState, after: DropdownState, expected: string | string[]): boolean {
  const expectedValues = (Array.isArray(expected) ? expected : [expected]).filter(Boolean).map(normalize);
  if (!expectedValues.length) return false;
  const changed = (["value", "text", "selected"] as const)
    .some(key => (before[key] ?? "") !== (after[key] ?? ""));
  if (!changed) return false;
  const actuals = [after.value, after.text, after.selected].filter((value): value is string => !!value?.trim());
  return actuals.some(actual => expectedValues.includes(normalize(actual)));
}
