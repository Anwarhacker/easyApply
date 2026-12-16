import { signals, type Control } from "../field-signals";
import { classifyMetadata } from "./classifiers";
import { scoreField } from "./confidence";
import type { DetectedField, FieldMetadata } from "./types";

function text(value: string | null | undefined) {
  return (value ?? "").trim().slice(0, 200);
}

export function collectFieldMetadata(element: Control, precomputedSignals?: string[]): FieldMetadata {
  const root = element.getRootNode() as Document | ShadowRoot;
  const backedSelect =
    element.matches(".select2-container, .chosen-container") &&
    element.previousElementSibling instanceof HTMLSelectElement
      ? element.previousElementSibling
      : null;
  const innerTrigger = !element.matches("input,select,textarea")
    ? element.querySelector<HTMLElement>("input[role='combobox'],input[aria-autocomplete],input[type='search'],[role='combobox'],[aria-haspopup='listbox'],input")
    : null;
  const labelOwner = backedSelect ?? element;
  const readLabelledBy = (node: Element | null) =>
    (node?.getAttribute("aria-labelledby") ?? "").split(/\s+/)
      .map(id => root.getElementById?.(id)?.textContent ?? "").filter(Boolean).join(" ");
  const ownLabelChild = !element.matches("input,select,textarea,label") ? element.querySelector(":scope > label") : null;
  const labelledBy = readLabelledBy(labelOwner) || readLabelledBy(innerTrigger);
  const directLabel = [...((labelOwner as HTMLInputElement).labels ?? []), ...((innerTrigger as HTMLInputElement | null)?.labels ?? [])]
    .map(label => label.textContent ?? "").filter(Boolean).join(" ") || (ownLabelChild?.textContent?.trim() ?? "");
  const componentLabel = element.closest("[cx-prop-label]")?.getAttribute("cx-prop-label")?.trim() || "";
  const input = element as HTMLInputElement;
  const triggerInput = innerTrigger as HTMLInputElement | null;
  return {
    tag: element.tagName.toLowerCase(),
    type: text(input.type).toLowerCase(),
    name: text(input.name || backedSelect?.name || triggerInput?.name),
    id: text(element.id || backedSelect?.id || innerTrigger?.id),
    placeholder: text(element.getAttribute("placeholder") || element.getAttribute("lt-prop-placeholder") || innerTrigger?.getAttribute("placeholder")),
    ariaLabel: text(element.getAttribute("aria-label") || backedSelect?.getAttribute("aria-label") || innerTrigger?.getAttribute("aria-label") || labelledBy),
    autocomplete: text(element.getAttribute("autocomplete") || backedSelect?.getAttribute("autocomplete") || innerTrigger?.getAttribute("autocomplete")),
    labelText: text(directLabel || componentLabel),
    signals: (precomputedSignals ?? signals(element)).map(text),
  };
}

export function detectField(element: Control, precomputedSignals?: string[]): DetectedField {
  const metadata = collectFieldMetadata(element, precomputedSignals);
  const type = classifyMetadata(metadata);
  const { confidence, evidence } = scoreField(metadata, type);
  return { element, type, confidence, evidence };
}
