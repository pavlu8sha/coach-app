import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const labels = {
  ru: ['Открыть MyFCApp', 'Индивидуальные и вратарские тренировки'],
  en: ['Open MyFCApp', 'Individual and goalkeeper training'],
  ka: ['MyFCApp-ის გახსნა', 'ინდივიდუალური და მეკარეთა ვარჯიშები'],
};
const privateScope = 'all_private_chats';

export async function syncCommands(call, apply = false) {
  const me = await call('getMe', {});
  if (me.username?.toLowerCase() !== 'myfcapp_bot') throw Error('Unexpected bot');
  const read = (type, language_code) => call('getMyCommands', { scope: { type }, language_code });
  const plans = [];
  // Snapshot all fallbacks before writing the language-neutral list.
  for (const language_code of ['', ...Object.keys(labels)]) {
    const before = await read(privateScope, language_code);
    const inherited = before.length ? before : plans[0]?.before.length ? plans[0].before
      : await read('default', language_code);
    const commands = [...(inherited.length || !language_code ? inherited : await read('default', ''))];
    const [start, booking] = labels[language_code || 'ru'];
    for (const [command, description] of Object.entries({ start, booking })) {
      if (!commands.some(c => c.command === command)) commands.push({ command, description });
    }
    if (commands.length > 100) throw Error('Too many commands');
    plans.push({ language_code, before, commands });
  }
  for (const { language_code, before, commands } of plans.reverse()) {
    if (!apply || isDeepStrictEqual(before, commands)) continue;
    if (!isDeepStrictEqual(before, await read(privateScope, language_code))) throw Error('Commands changed');
    await call('setMyCommands', { scope: { type: privateScope }, language_code, commands });
    if (!isDeepStrictEqual(commands, await read(privateScope, language_code))) throw Error('Verification failed');
  }
  return plans;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.TELEGRAM_SHARED_BOT_TOKEN;
  if (!token) throw Error('Missing TELEGRAM_SHARED_BOT_TOKEN');
  const apply = process.argv.slice(2).join(' ') === '--apply';
  const plans = await syncCommands(async (method, body) => {
    try {
      const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await response.json();
      if (response.ok && data.ok) return data.result;
    } catch { /* Never expose a URL containing the token. */ }
    throw Error('Telegram failed: ' + method);
  }, apply);
  console.log(JSON.stringify({ apply, plans }, null, 2));
}
