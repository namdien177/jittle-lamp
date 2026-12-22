/** Whether a key press is text for a field rather than a shortcut. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select, [role=application]") !== null;
}

/** Whether a dialog or menu is open and keeps the keyboard. */
export function hasOpenOverlay(): boolean {
  return document.querySelector("[role=dialog], [role=alertdialog], [role=menu], [role=listbox]") !== null;
}
