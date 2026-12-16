export type Control =
  HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLElement;
function captionText(node: Element): string {
  // A wrapping label can include every option; option text is not a field label.
  const copy = node.cloneNode(true) as Element;
  copy.querySelectorAll("input,textarea,select,option,script,style").forEach((el) => el.remove());
  return copy.textContent ?? "";
}
export function signals(el: Control): string[] {
  const root = el.getRootNode() as Document | ShadowRoot;
  const backedSelect =
    el.matches(".select2-container, .chosen-container") &&
    el.previousElementSibling instanceof HTMLSelectElement
      ? el.previousElementSibling
      : null;
  const innerTrigger = !el.matches("input,select,textarea")
    ? el.querySelector<HTMLElement>("input[role='combobox'],input[aria-autocomplete],input[type='search'],[role='combobox'],[aria-haspopup='listbox'],input")
    : null;
  const labelOwner = backedSelect ?? el;
  const radioGroup = el.closest("[role='radiogroup']");
  const radioGroupLabels = radioGroup ? [
    radioGroup.getAttribute("aria-label") ?? "",
    (radioGroup.getAttribute("aria-labelledby") ?? "").split(/\s+/).map(id => root.getElementById?.(id)?.textContent ?? "").join(" "),
  ] : [];
  const readLabelledBy = (node: Element | null) =>
    (node?.getAttribute("aria-labelledby") ?? "").split(/\s+/).map(id => root.getElementById?.(id)?.textContent ?? "").join(" ");
  const ownLabelChild = !el.matches("input,select,textarea,label") ? el.querySelector(":scope > label") : null;
  const directLabels = [
    ...radioGroupLabels,
    ...[...((labelOwner as HTMLInputElement).labels ?? [])].map(captionText),
    ...(ownLabelChild ? [captionText(ownLabelChild)] : []),
    el.getAttribute("aria-label") ?? "",
    readLabelledBy(el),
    ...(backedSelect ? [
      backedSelect.getAttribute("aria-label") ?? "",
      readLabelledBy(backedSelect),
    ] : []),
    ...(innerTrigger ? [
      ...[...((innerTrigger as HTMLInputElement).labels ?? [])].map(captionText),
      innerTrigger.getAttribute("aria-label") ?? "",
      readLabelledBy(innerTrigger),
    ] : []),
  ];
  const hasDirectLabel = directLabels.some(text => text.trim());
  // Some sites render a floating label beside the control without label[for].
  // Only inspect a local container with one control, never the whole form.
  const nearbyLabels: string[] = [];
  let container = el.parentElement;
  for (
    let depth = 0;
    container && depth < 2;
    depth++, container = container.parentElement
  ) {
    const controls = container.querySelectorAll(
      "input,textarea,select,lyte-dropdown,lyte-select,crm-select,crm-dropdown,crm-multi-select,crux-select,crux-dropdown,crux-select-component,crux-dropdown-component,mat-select,p-dropdown,el-select,v-select,[data-zcui*='select'],[data-zcui*='dropdown'],[data-component*='select'],[data-component*='dropdown'],[data-field-type*='select'],[data-field-type*='dropdown'],[role='combobox'],[role='listbox'],[aria-haspopup='listbox']"
    );
    if (
      container.matches("form,body,fieldset") ||
      controls.length > 1
    )
      break;
    for (const node of container.querySelectorAll("label,span,p,.lyteFieldLabel,.crux-field-label,.field-label")) {
      const target = node.getAttribute("for");
      if (target && target !== el.id) continue;
      if (node.querySelector("input,textarea,select")) continue;
      const value = node.textContent?.trim() ?? "";
      if (!value || value.length > 100 || nearbyLabels.includes(value)) continue;
      if (node.getClientRects().length > 0) {
        nearbyLabels.push(value);
        if (nearbyLabels.length >= 8) break;
      }
    }
  }

  // Row containers often hold combined controls like (Country Code + Phone)
  const row = el.closest(
    ".crc-form-row, .form-row, .form-group, crux-phone-component, crux-text-component, crux-number-component, crux-email-component, crux-date-component, crux-picklist-component, crux-lookup-component, crux-select-component, crux-dropdown-component, crux-field-component, rec-multi-radio-component, rec-multi-checkbox-component, .crux-field, lyte-field, tr"
  );
  if (row) {
    const rowLabel = row.querySelector("label, .lyteFieldLabel, [cx-prop-label], [lt-prop-label]");
    if (rowLabel && (!rowLabel.getAttribute("for") || rowLabel.getAttribute("for") === el.id) &&
      row.querySelectorAll("label, .lyteFieldLabel, [cx-prop-label], [lt-prop-label]").length === 1) {
      const lbl = (
        rowLabel.getAttribute("cx-prop-label") ||
        rowLabel.getAttribute("lt-prop-label") ||
        captionText(rowLabel) ||
        ""
      ).trim();
      if (lbl && lbl.length <= 100 && lbl.toLowerCase() !== "value" && !nearbyLabels.includes(lbl)) {
        nearbyLabels.push(lbl);
      }
    }
  }

  // Zoho/Lyte components keep the field's semantic label on an outer
  // `cx-prop-label` wrapper while inner widgets may carry unit/placeholder props
  // such as `lt-prop-label="INR"` or `lt-prop-label="value"`.
  const cxComponent = el.closest("[cx-prop-label]");
  const cxLabel = cxComponent?.getAttribute("cx-prop-label")?.trim() ?? "";
  const ltComponent = el.closest("[lt-prop-label]");
  const rawLtLabel = ltComponent?.getAttribute("lt-prop-label")?.trim() ?? "";
  const ltLabel = rawLtLabel.toLowerCase() === "value" ? "" : rawLtLabel;
  const selfLtLabelRaw = el.getAttribute("lt-prop-label")?.trim() ?? "";
  const selfLtLabel = selfLtLabelRaw.toLowerCase() === "value" ? "" : selfLtLabelRaw;
  const isRadioOrCheckbox =
    (el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox")) ||
    el.getAttribute("role") === "radio";
  const wrapper = el.closest("[data-zcqa]");
  const wrapperName =
    wrapper
      ?.getAttribute("data-zcqa")
      ?.replace(/^(manual|rec)_/, "")
      .replace(/_/g, " ") ?? "";
  const selfZcqa =
    el.getAttribute("data-zcqa")?.replace(/^(manual|rec)_/, "").replace(/_/g, " ") ?? "";
  return [
    ...directLabels,
    el.getAttribute("lt-prop-title") ?? "",
    ...(isRadioOrCheckbox ? [] : [cxLabel]),
    selfLtLabel,
    el.getAttribute("title") ?? "",
    el.getAttribute("data-label") ?? "",
    el.getAttribute("data-field") ?? "",
    wrapperName,
    selfZcqa,
    ...(hasDirectLabel ? [] : nearbyLabels),
    ...(isRadioOrCheckbox ? [cxLabel] : []),
    ltLabel,
    el.getAttribute("placeholder") ?? el.getAttribute("lt-prop-placeholder") ?? innerTrigger?.getAttribute("placeholder") ?? "",
    (el as HTMLInputElement).name || backedSelect?.name || (innerTrigger as HTMLInputElement | null)?.name || "",
    el.id || backedSelect?.id || innerTrigger?.id || "",
    el.getAttribute("autocomplete") ?? backedSelect?.getAttribute("autocomplete") ?? innerTrigger?.getAttribute("autocomplete") ?? "",
    el instanceof HTMLInputElement && el.type === "email" ? "email" : "",
    el.closest("fieldset")?.querySelector("legend")?.textContent ?? "",
  ];
}
