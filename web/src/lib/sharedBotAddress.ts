/**
 * Приложение открыто по адресу общего бота клубов (?app=clubs, docs/SHARED_BOT_SPLASH_ACCEPTANCE.md).
 * Нужен только заставке: до входа бот неизвестен. Для прав и выбора клуба не годится, адрес может набрать кто угодно;
 * там бот определяет сервер (launchedInSharedBot).
 */
export function sharedBotAddress(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('app') === 'clubs';
  } catch {
    return false;
  }
}
