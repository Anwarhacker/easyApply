import { signals, type Control } from "../field-signals";
import { classifyMetadata } from "./classifiers";
import { scoreField } from "./confidence";
import type { DetectedField, FieldMetadata } from "./types";

function text(value: string | null | undefined) {
  return (value ?? "").trim().slice(0, 200);
}

export function collectFieldMetadata(element: Control): FieldMetadata {
  const root = element.getRootNode() as Document | ShadowRoot;
  const backedSelect =
    element.matches(".select2-container, .chosen-container") &&
    element.previousElementSibling instanceof HTMLSelectElement
      ? element.previousElementSibling
      : null;
  const labelOwner = backedSelect ?? element;
  const labelledBy = (labelOwner.getAttribute("aria-labelledby") ?? "").split(/\s+/)
    .map(id => root.getElementById?.(id)?.textContent ?? "").filter(Boolean).join(" ");
  const directLabel = [...((labelOwner as HTMLInputElement).labels ?? [])]
    .map(label => label.textContent ?? "").filter(Boolean).join(" ");
  const componentLabel = element.closest("[cx-prop-label]")?.getAttribute("cx-prop-label")?.trim() || "";
  const input = element as HTMLInputElement;
  return {
    tag: element.tagName.toLowerCase(),
    type: text(input.type).toLowerCase(),
    name: text(input.name || backedSelect?.name),
    id: text(element.id || backedSelect?.id),
    placeholder: text(element.getAttribute("placeholder") || element.getAttribute("lt-prop-placeholder")),
    ariaLabel: text(element.getAttribute("aria-label") || backedSelect?.getAttribute("aria-label") || labelledBy),
    autocomplete: text(element.getAttribute("autocomplete") || backedSelect?.getAttribute("autocomplete")),
    labelText: text(directLabel || componentLabel),
    signals: signals(element).map(text),
  };
}

export function detectField(element: Control): DetectedField {
  const metadata = collectFieldMetadata(element);
  const type = classifyMetadata(metadata);
  const { confidence, evidence } = scoreField(metadata, type);
  return { element, type, confidence, evidence };
}
