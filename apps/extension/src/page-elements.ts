/** Finds a part of an extension page by its data-role. */
export function pageElement<ElementType extends HTMLElement>(role: string): ElementType {
  const element = document.querySelector<ElementType>(`[data-role='${role}']`);
  if (!element) throw new Error(`The page has no ${role}.`);
  return element;
}

/** Changes text only when it differs, so a screen reader is not made to say it again. */
export function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

export function addPageStyles(styles: string): void {
  const element = document.createElement("style");
  element.textContent = styles;
  document.head.append(element);
}
