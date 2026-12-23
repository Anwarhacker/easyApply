export type Control =
  HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLElement;
function captionText(node: Element): string {
  // A wrapping label can include every option; option text is not a field label.
  const copy = node.cloneNode(true) as Element;
  copy.querySelectorAll("input,textarea,select,option,script,style").forEach((el) => el.remove());
  return copy.textContent ?? "";
}
function isFieldNoise(text: string): boolean {
  return /^\d+\s*\/\s*\d+$/.test(text) || /^(?:this field is required\.?|required\.?|field is required\.?)$/i.test(text);
}
function isLeafLabelContainer(node: Element): boolean {
  if (node.querySelector("input,textarea,select,button,[role='combobox'],[role='listbox'],[role='radio']")) return false;
  if (node.tagName === "DIV") {
    if (node.querySelector("div,p,ul,ol,table,label,h1,h2,h3,h4,h5,h6")) return false;
    if ([...node.children].some((ch) => (ch.textContent?.trim().length ?? 0) > 1)) return false;
  }
  return true;
}
function radioGroupHeaderLabels(group: Element, root: Document | ShadowRoot): string[] {
  const optionIds = new Set<string>();
  const radioLabels = new Set<Element>();
  for (const radio of group.querySelectorAll("input[type='radio'],[role='radio']")) {
    const labelledBy = radio.getAttribute("aria-labelledby") ?? "";
    for (const id of labelledBy.split(/\s+/).filter(Boolean)) optionIds.add(id);
    if (radio instanceof HTMLInputElement) {
      for (const lbl of radio.labels ?? []) radioLabels.add(lbl);
    }
    const parentLabel = radio.closest("label");
    if (parentLabel) radioLabels.add(parentLabel);
  }
  const headers: string[] = [];
  for (const node of group.querySelectorAll("legend,label,p,span,div,h1,h2,h3,h4,h5,h6,strong,dt,.lyteFieldLabel,.crux-field-label,.field-label")) {
    if (node.id && optionIds.has(node.id)) continue;
    if (radioLabels.has(node) || [...radioLabels].some((lbl) => lbl.contains(node))) continue;
    if (node.closest("[role='radio']")) continue;
    if (!isLeafLabelContainer(node)) continue;
    const target = node.getAttribute("for");
    if (target && root.getElementById?.(target)?.matches("input[type='radio'],[role='radio']")) continue;
    const value = node.textContent?.trim() ?? "";
    if (!value || value.length > 250 || isFieldNoise(value) || headers.includes(value)) continue;
    if (node.getClientRects().length > 0) {
      headers.push(value);
      if (headers.length >= 4) break;
    }
  }
  return headers;
}
function findNamedRadioGroupContainer(el: Control, root: Document | ShadowRoot): Element | null {
  if (!(el instanceof HTMLInputElement) || el.type !== "radio" || !el.name) return null;
  const totalInGroup = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    .filter((r) => r.name === el.name && r.form === el.form).length;
  if (totalInGroup < 2) return null;
  let found: Element | null = null;
  let node = el.parentElement;
  for (let depth = 0; node && depth < 4 && !node.matches("form,body"); depth++, node = node.parentElement) {
    const controls = [...node.querySelectorAll("input,textarea,select,[role='combobox'],[role='listbox'],[role='radio']")]
      .filter((c) => !(c instanceof HTMLInputElement && c.type === "hidden"));
    const onlyThisGroup = controls.length > 0 && controls.every((c) =>
      c instanceof HTMLInputElement && c.type === "radio" && c.name === el.name && c.form === el.form
    );
    if (!onlyThisGroup) break;
    if (controls.length === totalInGroup) {
      found = node;
    }
  }
  return found;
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
  const radioGroup = el.closest("[role='radiogroup']") ??
    ((el instanceof HTMLInputElement && el.type === "radio") || el.getAttribute("role") === "radio"
      ? el.closest("fieldset") ?? findNamedRadioGroupContainer(el, root)
      : null);
  const directRadioGroupLabels = radioGroup ? [
    radioGroup.getAttribute("aria-label") ?? "",
    (radioGroup.getAttribute("aria-labelledby") ?? "").split(/\s+/).map(id => root.getElementById?.(id)?.textContent ?? "").join(" "),
  ] : [];
  const radioGroupLabels = radioGroup && !directRadioGroupLabels.some((text) => text.trim())
    ? [...directRadioGroupLabels, ...radioGroupHeaderLabels(radioGroup, root)]
    : directRadioGroupLabels;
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
  const controlSelector =
    "input,textarea,select,lyte-dropdown,lyte-select,crm-select,crm-dropdown,crm-multi-select,crux-select,crux-dropdown,crux-select-component,crux-dropdown-component,mat-select,p-dropdown,el-select,v-select,ant-select,lightning-combobox,lightning-base-combobox,[data-zcui*='select'],[data-zcui*='dropdown'],[data-component*='select'],[data-component*='dropdown'],[data-field-type*='select'],[data-field-type*='dropdown'],[role='combobox'],[role='listbox'],[aria-haspopup='listbox']";
  const nearbyLabels: string[] = [];
  if (!hasDirectLabel) {
    let container = el.parentElement;
    for (
      let depth = 0;
      container && depth < 5;
      depth++, container = container.parentElement
    ) {
      if (container.matches("form,body,fieldset")) break;
      const rawControls = [...container.querySelectorAll(controlSelector)].filter((c) => {
        if (c instanceof HTMLInputElement && c.type === "hidden") return false;
        if (c !== el && el.contains(c)) return false;
        return true;
      });
      const ownedListIds = new Set(
        rawControls
          .filter((c) => c.getAttribute("role") !== "listbox")
          .flatMap((c) => `${c.getAttribute("aria-controls") || ""} ${c.getAttribute("aria-owns") || ""}`.split(/\s+/).filter(Boolean))
      );
      const independentControls = rawControls.filter((c) => {
        if (c.getAttribute("role") === "listbox" && c.id && ownedListIds.has(c.id)) return false;
        return !rawControls.some((other) => other !== c && other.contains(c));
      });
      if (independentControls.length > 1) break;
      for (const node of container.querySelectorAll("label,span,p,div,h1,h2,h3,h4,h5,h6,strong,dt,.lyteFieldLabel,.crux-field-label,.field-label")) {
        if (el.contains(node)) continue;
        const target = node.getAttribute("for");
        if (target && target !== el.id) continue;
        if (!isLeafLabelContainer(node)) continue;
        const value = node.textContent?.trim() ?? "";
        if (!value || value.length > 250 || isFieldNoise(value) || nearbyLabels.includes(value)) continue;
        if (node.getClientRects().length > 0) {
          nearbyLabels.push(value);
          if (nearbyLabels.length >= 8) break;
        }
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
