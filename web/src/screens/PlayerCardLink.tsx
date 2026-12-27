import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { errMsg } from '../lib/coach';
import { tgApp, inTelegram } from '../lib/telegram';
import type { CardTheme } from '../lib/playerCard';
import { tr } from '../i18n';

// Публичная ссылка на карточку (К3, docs/PLAYER_CARD_PUBLIC_ACCEPTANCE.md П2.3–П2.4). Видит только родитель.
// Публично только выбранные поля: имя (без фамилии), позиция, номер, группа, год рождения, фото (0389, по умолчанию выключено). Токен показывается один раз.
type Fields = { first_name: boolean; last_name: boolean; position: boolean; number: boolean; group: boolean; birth_year: boolean; photo: boolean };
const NONE: Fields = { first_name: false, last_name: false, position: false, number: false, group: false, birth_year: false, photo: false };
const LABELS: { k: keyof Fields; label: string }[] = [
  { k: 'first_name', label: tr('Имя') }, { k: 'last_name', label: tr('Фамилия') }, { k: 'position', label: tr('Позиция') }, { k: 'number', label: tr('Номер') },
  { k: 'group', label: tr('Группа') }, { k: 'birth_year', label: tr('Год рождения') },
  { k: 'photo', label: tr('Фото') },
];
type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; active: boolean; fields: Fields; theme: string };

export const cardLinkUrl = (tok: string) => `${window.location.origin}/card#${tok}`;
// Пока 0389 не применена, сервер отклоняет ключ photo: выключенное фото не отправляем (для сервера это то же, что false).
const wire = ({ photo, ...rest }: Fields) => (photo ? { ...rest, photo } : rest);
const anyOn = (f: Fields) => Object.values(f).some(Boolean);

const EMPTY_NOTE: Record<keyof Fields, string> = {
  first_name: tr('— не заполнено в профиле'), last_name: tr('— не заполнена в профиле'), position: tr('— не заполнена в профиле'), number: tr('— нет номера на этот сезон'),
  group: tr('— не указана'), birth_year: tr('— не указан'), photo: tr('— фото не загружено'),
};

/** filled: есть ли у игрока данные для поля (из профиля). Без него пометок нет. Пустое поле выбрать можно, на странице его просто не будет. */
export default function PlayerCardLink({ playerId, filled, theme, onShowBack }: { playerId: string; filled?: Partial<Fields>; theme?: CardTheme; onShowBack?: (url: string) => void }) {
  const [st, setSt] = useState<State>({ status: 'loading' });
  const [draft, setDraft] = useState<Fields>(NONE);
  const [confirming, setConfirming] = useState(false);
  const [tok, setTok] = useState<string | null>(null); // показывается один раз
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = useCallback(async () => {
    setSt({ status: 'loading' });
    const r = await supabase.rpc('player_card_link_get', { p: playerId });
    if (!alive.current) return;
    if (r.error) return setSt({ status: 'error' });
    const d = (r.data ?? {}) as { active?: boolean; theme?: string; fields?: Partial<Fields> };
    const f = { ...NONE, ...(d.fields ?? {}) };
    setSt({ status: 'ready', active: d.active === true, fields: f, theme: d.theme ?? 'classic' });
    if (d.active === true) setDraft(f);
  }, [playerId]);
  useEffect(() => { void load(); }, [load]);

  // Стиль карточки родителя уходит на ссылку сам: при выпуске и при любой смене, пока ссылка активна (тихо, без сообщений)
  const synced = useRef<string | null>(null);
  const serverTheme = st.status === 'ready' && st.active ? st.theme : null;
  useEffect(() => {
    if (!theme || serverTheme === null || serverTheme === theme) { synced.current = null; return; }
    if (synced.current === theme) return;
    synced.current = theme;
    void supabase.rpc('player_card_link_theme', { p: playerId, t: theme }).then(r => {
      if (!alive.current) return;
      if (r.error) synced.current = null;
      else setSt(s => (s.status === 'ready' ? { ...s, theme } : s));
    });
  }, [theme, serverTheme, playerId]);

  // Одно действие за раз: двойное нажатие не выпускает вторую ссылку
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setErr(null);
    setNote(null);
    try { await fn(); } catch (e) { if (alive.current) setErr(errMsg(e as { message?: string })); } finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  const fail = (e: { message?: string }) => { throw e; };

  const create = () => run(async () => {
    const r = await supabase.rpc('player_card_link_create', { p: playerId, fields: wire(draft) });
    if (r.error) return fail(r.error);
    if (!alive.current) return;
    setConfirming(false);
    setTok(String(r.data));
    await load();
  });
  const save = () => run(async () => {
    const r = await supabase.rpc('player_card_link_set', { p: playerId, fields: wire(draft) });
    if (r.error) return fail(r.error);
    if (alive.current) setNote(tr('Поля сохранены. Адрес ссылки не изменился.'));
    await load();
  });
  const revoke = () => run(async () => {
    const r = await supabase.rpc('player_card_link_revoke', { p: playerId });
    if (r.error) return fail(r.error);
    if (!alive.current) return;
    setTok(null);
    setDraft(NONE);
    setNote(tr('Ссылка отключена. Старый адрес больше не открывается.'));
    await load();
  });
  const regen = () => run(async () => {
    const r = await supabase.rpc('player_card_link_regen', { p: playerId });
    if (r.error) return fail(r.error);
    if (alive.current) setTok(String(r.data));
    await load();
  });

  const copy = async () => {
    if (!tok) return;
    try { await navigator.clipboard.writeText(cardLinkUrl(tok)); setNote(tr('Ссылка скопирована.')); } catch {
      // адрес в поле с выделением целиком одним касанием: частично скопированный адрес открывается как «Ссылка не работает»
      setNote(tr('Не удалось скопировать: нажмите на адрес, он выделится целиком, или нажмите «Открыть».'));
    }
  };
  // Открыть в браузере без копирования: в Telegram через openLink, иначе новая вкладка
  const openIt = () => {
    if (!tok) return;
    const url = cardLinkUrl(tok);
    const app = tgApp();
    if (inTelegram() && app?.openLink) app.openLink(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  };
  const share = async () => {
    if (!tok) return;
    try { await navigator.share({ url: cardLinkUrl(tok) }); } catch { /* закрыли окно отправки */ }
  };

  const toggles = (disabled: boolean) => LABELS.map(f => (
    <label key={f.k} className="ks-pcard-opt">
      <input type="checkbox" aria-label={tr('В ссылке: {label}', { label: f.label })} checked={draft[f.k]} disabled={disabled} onChange={e => setDraft(d => ({ ...d, [f.k]: e.target.checked }))} />
      <span>{f.label}</span>
      {filled && filled[f.k] === false && <span className="muted"> {EMPTY_NOTE[f.k]}</span>}
    </label>
  ));

  return (
    <section className="ks-card" aria-label={tr('Публичная ссылка')}>
      <h2 style={{ marginTop: 0 }}>{tr('Публичная ссылка')}</h2>
      {st.status === 'loading' && <p className="muted">{tr('Проверяю ссылку…')}</p>}
      {st.status === 'error' && (
        <>
          <p className="muted">{tr('Не удалось загрузить состояние ссылки.')}</p>
          <button type="button" className="ks-btn secondary" onClick={() => void load()}>{tr('Повторить')}</button>
        </>
      )}
      {st.status === 'ready' && (
        <>
          <p className="muted">{tr('Карточку может открыть любой, у кого есть ссылка. Фамилия и фото видны, только если для ссылки включены эти поля. Статистика не показывается. Цвет карточки такой же, как на экране выше.')}</p>
          {toggles(busy)}
          {!st.active && !confirming && (
            <button type="button" className="ks-btn" disabled={busy || !anyOn(draft)} onClick={() => setConfirming(true)}>{tr('Создать ссылку')}</button>
          )}
          {!st.active && confirming && (
            <div role="group" aria-label={tr('Подтверждение')}>
              <p>{tr('Создать публичную ссылку? Выбранные поля сможет открыть любой, у кого она есть. Отключить ее можно в любой момент.')}</p>
              <div className="ks-pcard-actions">
                <button type="button" className="ks-btn" disabled={busy} onClick={() => void create()}>{tr('Создать')}</button>
                <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setConfirming(false)}>{tr('Отмена')}</button>
              </div>
            </div>
          )}
          {st.active && (
            <>
              {tok ? (
                <div role="group" aria-label={tr('Адрес ссылки')}>
                  <p className="muted">{tr('Адрес показывается один раз. Скопируйте его сейчас.')}</p>
                  <p className="ks-input" data-testid="card-link-url" style={{ wordBreak: 'break-all', userSelect: 'all', WebkitUserSelect: 'all', margin: 0 }}>{cardLinkUrl(tok)}</p>
                  <div className="ks-pcard-actions">
                    <button type="button" className="ks-btn" onClick={() => void copy()}>{tr('Копировать')}</button>
                    <button type="button" className="ks-btn secondary" onClick={openIt}>{tr('Открыть')}</button>
                    {onShowBack && <button type="button" className="ks-btn secondary" onClick={() => onShowBack(cardLinkUrl(tok))}>{tr('Оборот с QR')}</button>}
                    {typeof navigator.share === 'function' && <button type="button" className="ks-btn secondary" onClick={() => void share()}>{tr('Поделиться')}</button>}
                  </div>
                </div>
              ) : (
                <p className="muted">{tr('Ссылка выпущена. Адрес не хранится: если потеряли, выпустите новую.')}</p>
              )}
              <div className="ks-pcard-actions">
                <button type="button" className="ks-btn secondary" disabled={busy || !anyOn(draft)} onClick={() => void save()}>{tr('Сохранить поля')}</button>
                <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void regen()}>{tr('Выпустить новую')}</button>
                <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void revoke()}>{tr('Отключить')}</button>
              </div>
            </>
          )}
        </>
      )}
      {note && <p className="muted" role="status">{note}</p>}
      {err && <p role="alert" className="error">{err}</p>}
    </section>
  );
}
