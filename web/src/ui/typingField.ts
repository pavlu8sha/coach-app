// Поля, у которых на телефоне открывается клавиатура (флажки, кнопки и списки ее не открывают; дата и время открывают барабан).
const NO_KEYBOARD = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color', 'hidden', 'date', 'time', 'datetime-local', 'month', 'week']);
export function typingField(el: Element | null): el is HTMLElement {
  if (el instanceof HTMLInputElement) return !NO_KEYBOARD.has(el.type) && !el.readOnly && !el.disabled;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  return el instanceof HTMLElement && el.isContentEditable;
}
