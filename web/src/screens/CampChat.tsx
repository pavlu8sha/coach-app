import { useEffect, useState } from 'react';
import { errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { tgApp } from '../lib/telegram';
import { tr } from '../i18n';

// Ссылка на чат сбора (#989, 0443). Условия Ч1-Ч8: docs/CAMP_CHAT_LINK_ACCEPTANCE.md. Кому показать ссылку, решает база.

type Chat = { state: 'loading' } | { state: 'ready'; url: string | null } | { state: 'absent' } | { state: 'error'; text: string };
const isHttps = (u: string) => /^https:\/\/\S+$/.test(u) && u.length <= 300; // то же правило, что в базе (0443)
/** Полный адрес: после https:// есть имя сайта с точкой (#1487). База проверяет только начало и пробелы. */
const hasSite = (u: string) => {
  if (!/^https:\/\/[^\s/?#\\]/.test(u)) return false;
  try { return /[^.]\.[^.]/.test(new URL(u).hostname); } catch { return false; }
};
const chatUrlError = (u: string): string | null =>
  u === '' ? null : !isHttps(u) ? tr('Ссылка должна начинаться с https:// и быть без пробелов.')
    : !hasSite(u) ? tr('Укажите полный адрес с именем сайта, например https://t.me/…') : null;

function useCampChat(campId: string) {
  const [chat, setChat] = useState<Chat>({ state: 'loading' });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    setChat({ state: 'loading' });
    void Promise.resolve(supabase.rpc('camp_chat_get', { cid: campId })).then(
      r => {
        if (!live) return;
        if (r.error) return setChat(r.error.code === 'PGRST202' ? { state: 'absent' } : { state: 'error', text: errMsg(r.error) }); // функции еще нет в базе
        setChat({ state: 'ready', url: typeof r.data === 'string' && isHttps(r.data) ? r.data : null });
      },
      e => { if (live) setChat({ state: 'error', text: errMsg(e) }); },
    );
    return () => { live = false; };
  }, [campId, reload]);
  return { chat, setChat, retry: () => setReload(n => n + 1) };
}

/** Записанный родитель: «Перейти в чат сбора». Ссылки нет — ничего не показываем. */
export function CampChatButton({ campId }: { campId: string }) {
  const { chat, retry } = useCampChat(campId);
  if (chat.state === 'error') {
    return (
      <section className="ks-card" aria-label={tr('Чат сбора')}>
        <p role="alert" className="error" style={{ marginTop: 0 }}>{tr('Не удалось загрузить ссылку на чат сбора.')}</p>
        <button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} onClick={retry}>{tr('Повторить')}</button>
      </section>
    );
  }
  if (chat.state !== 'ready' || !chat.url) return null;
  const url = chat.url;
  return (
    <a className="ks-btn secondary" style={{ textAlign: 'center', textDecoration: 'none' }} href={url} target="_blank" rel="noreferrer noopener"
      onClick={e => {
        const app = tgApp();
        const open = /^https:\/\/t\.me\//i.test(url) ? app?.openTelegramLink : app?.openLink;
        if (app && open) { e.preventDefault(); open.call(app, url); }
      }}>{tr('Перейти в чат сбора')}</a>
  );
}

/** Администратор: задать, заменить или убрать ссылку. Пока текущая не прочитана, сохранить нельзя (Ч7). */
export function CampChatSettings({ campId }: { campId: string }) {
  const { chat, setChat, retry } = useCampChat(campId);
  const [draft, setDraft] = useState<string | null>(null); // null — не правили, показываем сохраненную
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const saved = chat.state === 'ready' ? chat.url ?? '' : '';
  const value = draft ?? saved;
  const clean = value.trim();
  const bad = chatUrlError(clean);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await supabase.rpc('camp_chat_set', { cid: campId, u: clean });
      if (r.error) return setMsg({ ok: false, text: r.error.message.includes('bad chat url') ? tr('Ссылка должна начинаться с https:// и быть без пробелов.') : errMsg(r.error) });
      setChat({ state: 'ready', url: (r.data as string | null) ?? null });
      setDraft(null);
      setMsg({ ok: true, text: clean ? tr('Ссылка сохранена. Ее видят записанные родители.') : tr('Ссылка убрана.') });
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h3>{tr('Чат сбора')}</h3>
      {chat.state === 'loading' && <p className="muted" role="status" style={{ margin: '4px 0' }}>{tr('Загрузка…')}</p>}
      {chat.state === 'absent' && <p className="muted" style={{ margin: '4px 0' }}>{tr('Раздел еще не установлен в базе (миграция 0443).')}</p>}
      {chat.state === 'error' && (
        <>
          <p role="alert" className="error">{chat.text}</p>
          <button type="button" className="ks-btn secondary" onClick={retry}>{tr('Повторить')}</button>
        </>
      )}
      {chat.state === 'ready' && (
        <>
          <label className="field">{tr('Ссылка на чат')}<input type="url" inputMode="url" value={value} maxLength={300} disabled={busy} placeholder="https://t.me/…" onChange={e => { setDraft(e.target.value); setMsg(null); }} /></label>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Кнопку «Перейти в чат сбора» видят только родители с действующей записью. Пусто: кнопки нет.')}</p>
          {bad && <p className="error">{bad}</p>}
          {msg && <p className={msg.ok ? 'muted' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
          <button type="button" className="ks-btn" disabled={busy || bad !== null || clean === saved} onClick={() => void save()}>{tr('Сохранить ссылку на чат')}</button>
        </>
      )}
    </>
  );
}
