import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const labels = {
  ru: 'Открыть MyFCApp',
  en: 'Open MyFCApp',
  ka: 'MyFCApp-ის გახსნა',
};
const privateScope = 'all_private_chats';

export async function syncCommands(call, apply = false) {
  const me = await call('getMe', {});
  if (me.username?.toLowerCase() !== 'myfcapp_bot') throw Error('Unexpected bot');
  const read = (type, language_code) => call('getMyCommands', { scope: { type }, language_code });
  const plans = [];
  // Snapshot all fallbacks before writing the language-neutral list.
  for (const language_code of ['', ...Object.keys(labels)]) {
    const sources = [];
    for (const type of [privateScope, 'default']) {
      for (const lang of new Set([language_code, ''])) {
        const list = await read(type, lang);
        sources.push({ type, lang, list });
        if (list.length) break;
      }
      if (sources.at(-1).list.length) break;
    }
    const before = sources[0].list;
    const source = sources.at(-1);
    const description = labels[language_code || 'ru'];
    const commands = source.list.filter(c => c.command !== 'booking').map(c =>
      c.command === 'start' && language_code !== source.lang ? { ...c, description } : c);
    if (!commands.some(c => c.command === 'start')) commands.unshift({ command: 'start', description });
    if (commands.length > 100) throw Error('Too many commands');
    plans.push({ language_code, before, commands, sources });
  }
  async function verify({ sources }) {
    for (const { type, lang, list } of sources) {
      if (!isDeepStrictEqual(list, await read(type, lang))) throw Error('Commands changed');
    }
  }
  if (apply) for (const plan of plans) await verify(plan);
  for (const plan of plans.reverse()) {
    const { language_code, before, commands } = plan;
    if (!apply || isDeepStrictEqual(before, commands)) continue;
    await verify(plan);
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
