// Slash shortcuts are accepted only as messages from the person in their private chat.
export function shortcut(message) {
  const id = message?.from?.id;
  if (typeof message?.text !== 'string' || typeof id !== 'number' || message.chat?.type !== 'private' || message.chat.id !== id) return null;
  return /^\/(booking|trial)\s*$/i.exec(message.text)?.[1].toLowerCase() ?? null;
}
