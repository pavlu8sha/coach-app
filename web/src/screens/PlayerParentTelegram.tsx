// #699: ordinary UI using the 0471 documented contract. No username is read by
// status, written into app caches or displayed after an action.
import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { tgApp, inTelegram } from '../lib/telegram';
import { ConfirmSheet } from '../ui/ConfirmSheet';

type State = 'missing' | 'ready' | 'expired' | 'revoked' | 'stale' | 'blocked' | 'withdraw_only';
export type ManualContactView = { state: State; canRevoke?: boolean; source_version?: string };
type Reply = ManualContactView & { username?: string };
type Action = 'status' | 'open' | 'confirm' | 'revoke';
const nickname = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
const versionPattern = /^[0-9a-fA-F]{64}$/;
const states: State[] = ['missing', 'ready', 'expired', 'revoked', 'stale', 'blocked', 'withdraw_only'];
class ContactError extends Error {
  constructor(readonly code: string) { super('Contact request failed'); }
}
async function contactRequest(playerId: string, action: Action, form?: { username: string; sourceVersion: string }): Promise<Reply> {
  const r = await supabase.rpc('player_manual_telegram_contact', {
    p_player: playerId, p_action: action,
    ...(action === 'confirm' && form ? { p_username: form.username, p_confirmed: true, p_source_version: form.sourceVersion } : {}),
  });
  if (r.error) throw new ContactError(r.error.code ?? '');
  const value = r.data as Reply | null;
  if (!value || !states.includes(value.state)) throw new ContactError('');
  return value;
}
/** Launch only in response to the explicit Write action; no message is sent. */
function launch(username: string) {
  const url = 'https://t.me/' + username;
  const app = inTelegram() ? tgApp() : null;
  if (typeof app?.openTelegramLink === 'function') app.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

export default function PlayerParentTelegram({ playerId, withdrawOnly, openContact = launch }: {
  playerId: string; withdrawOnly: boolean; openContact?: (username: string) => void;
}) {
  const live = useRef(true);
  const lock = useRef(false);
  const [contact, setContact] = useState<ManualContactView | null>(null);
  const [busy, setBusy] = useState(false), [editing, setEditing] = useState(false);
  const [username, setUsername] = useState(''), [confirmed, setConfirmed] = useState(false);
  const [sourceVersion, setSourceVersion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const revokeOnly = withdrawOnly || contact?.state === 'withdraw_only';
  const validNick = nickname.test(username.trim().replace(/^@/, ''));

  // Do not retain the reply's transient username or a form's opaque version in display state.
  async function fresh() {
    let next: Reply;
    try { next = await contactRequest(playerId, 'status'); }
    catch (e) {
      // An inactive/unassigned player with no contact has no available action.
      if (!withdrawOnly || !(e instanceof ContactError) || e.code !== '42501') throw e;
      next = { state: 'withdraw_only', canRevoke: false };
    }
    if (live.current) setContact({ state: next.state, canRevoke: next.canRevoke === true });
    return next;
  }
  function clearForm() {
    setEditing(false); setUsername(''); setConfirmed(false); setSourceVersion(null);
  }
  async function run(action: () => Promise<void>, failure: string) {
    if (!live.current || lock.current) return;
    lock.current = true; setBusy(true); setError(null); setNotice(null);
    try { await action(); }
    catch { if (live.current) setError(failure); }
    finally { lock.current = false; if (live.current) setBusy(false); }
  }
  async function read(edit = false) {
    await run(async () => {
      setContact(null);
      const next = await fresh();
      if (!live.current || !edit || withdrawOnly) return;
      if (next.state !== 'blocked' && next.state !== 'withdraw_only' &&
          typeof next.source_version === 'string' && versionPattern.test(next.source_version)) {
        setSourceVersion(next.source_version); setUsername(''); setConfirmed(false); setEditing(true);
      } else if (next.state !== 'blocked' && next.state !== 'withdraw_only') setError(tr('Не удалось открыть форму контакта. Повторите проверку.'));
    }, tr('Не удалось проверить контакт родителя.'));
  }
  async function refreshAfterAction() {
    if (!live.current) return;
    setContact(null);
    try { return await fresh(); }
    catch { if (live.current) setError(tr('Не удалось проверить контакт родителя.')); }
  }
  async function save() {
    if (revokeOnly || !confirmed || !sourceVersion || !validNick) return;
    const submitted = username.trim();
    const version = sourceVersion;
    await run(async () => {
      let result: Reply;
      try { result = await contactRequest(playerId, 'confirm', { username: submitted, sourceVersion: version }); }
      catch (e) {
        // A lost response is not proof of failure or success. Refresh without replaying
        // the mutation; the user can start a new confirmation from current state.
        if (!live.current) return;
        clearForm();
        await refreshAfterAction();
        if (live.current) setNotice(e instanceof ContactError && e.code === '22023'
          ? tr('Имя пользователя Telegram не подошло. Проверьте имя и подтвердите заново.')
          : tr('Результат сохранения не подтвержден. Проверьте состояние контакта перед повторным подтверждением.'));
        return;
      }
      if (!live.current) return;
      clearForm();
      await refreshAfterAction();
      if (!live.current) return;
      if (result.state === 'ready') setNotice(tr('Контакт сохранен.'));
      else setNotice(tr('Контакт или согласие изменились. Проверьте адрес у родителя и подтвердите заново.'));
    }, tr('Не удалось проверить контакт родителя.'));
  }
  async function open() {
    if (revokeOnly || contact?.state !== 'ready') return;
    await run(async () => {
      let opened = false;
      try {
        const result = await contactRequest(playerId, 'open');
        if (live.current && result.state === 'ready' && typeof result.username === 'string' && nickname.test(result.username)) {
          openContact(result.username); opened = true;
        }
      } catch { /* show a neutral result and reload current status below */ }
      if (!live.current) return;
      await refreshAfterAction();
      if (live.current && !opened) setNotice(tr('Не удалось открыть контакт родителя в Telegram.'));
    }, tr('Не удалось открыть контакт родителя в Telegram.'));
  }
  async function revoke() {
    if (!contact?.canRevoke) return;
    setConfirmRevoke(false);
    await run(async () => {
      let revoked = false;
      try { revoked = (await contactRequest(playerId, 'revoke')).state === 'revoked'; }
      catch { /* check current state instead of implying a failed mutation */ }
      if (!live.current) return;
      clearForm();
      const next = await refreshAfterAction();
      if (live.current && next?.state !== 'revoked') setNotice(revoked ? tr('Контакт отозван.') : tr('Результат отзыва не подтвержден. Проверьте состояние контакта.'));
    }, tr('Не удалось проверить контакт родителя.'));
  }
  useEffect(() => {
    live.current = true;
    void read();
    return () => { live.current = false; };
  }, []); // PlayerCard remounts this component for a different player/status.

  if (contact?.state === 'withdraw_only' && !contact.canRevoke && withdrawOnly && !notice && !error) return null;
  return <section className="ks-card" aria-label={tr('Telegram родителя')} style={{ display: 'grid', gap: 10, minWidth: 0, overflowWrap: 'anywhere' }}>
    <strong>{tr('Telegram родителя')}</strong>
    {busy && !contact && !editing && <p role="status">{tr('Загрузка…')}</p>}
    {contact?.state === 'ready' && <><p className="ks-muted">{tr('Контакт подтвержден родителем и внесен администратором. Telegram не проверял адрес.')}</p><p className="muted">{tr('Личное подтверждение действует 90 дней.')}</p></>}
    {contact?.state === 'missing' && <p className="muted">{tr('Подтвержденного контакта нет.')}</p>}
    {contact?.state === 'expired' && <p className="muted">{tr('Подтвердите актуальность контакта у родителя заново.')}</p>}
    {contact?.state === 'revoked' && <p className="muted">{tr('Контакт отозван.')}</p>}
    {contact?.state === 'blocked' && <p className="muted">{tr('Контакт недоступен: проверьте согласие и данные о родителях.')}</p>}
    {revokeOnly && contact?.canRevoke && <p className="muted">{tr('Доступен только отзыв контакта.')}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {editing && !revokeOnly ? <div style={{ display: 'grid', gap: 10 }}>
      <label className="field">{tr('Имя пользователя личного Telegram')}<input value={username} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={33} disabled={busy} onChange={e => setUsername(e.target.value)} /></label>
      {username.trim() && !validNick && <p className="muted">{tr('Введите имя пользователя Telegram, не ссылку.')}</p>}
      <label className="ks-line" style={{ justifyContent: 'flex-start', alignItems: 'flex-start', flexWrap: 'nowrap', gap: 8 }}><input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} /><span>{tr('Родитель лично подтвердил этот адрес и разрешил клубу писать ему в Telegram.')}</span></label>
      <div className="ks-actions" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="ks-btn" style={{ flex: '1 1 128px' }} disabled={busy || !confirmed || !validNick || !sourceVersion} onClick={() => void save()}>{tr('Сохранить контакт')}</button>
        <button type="button" className="ks-btn secondary" style={{ flex: '1 1 128px' }} disabled={busy} onClick={clearForm}>{tr('Отмена')}</button>
      </div>
    </div> : <>
      {!revokeOnly && contact?.state === 'ready' && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void open()}>{tr('Написать в Telegram')}</button>}
      {!revokeOnly && contact && ['missing','ready','expired','revoked'].includes(contact.state) && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void read(true)}>{tr('Указать контакт')}</button>}
      {contact?.canRevoke && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setConfirmRevoke(true)}>{tr('Отозвать контакт')}</button>}
      {!contact && !busy && <button type="button" className="ks-btn secondary" onClick={() => void read()}>{tr('Повторить проверку контакта')}</button>}
    </>}
    {confirmRevoke && <ConfirmSheet title={tr('Отозвать контакт родителя?')} note={tr('Старый контакт больше не будет доступен.')} confirmLabel={tr('Отозвать контакт')} busy={busy} danger onConfirm={() => void revoke()} onCancel={() => setConfirmRevoke(false)} />}
  </section>;
}
