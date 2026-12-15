import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { tgApp } from '../lib/telegram';

type Contact = { state: 'missing' | 'ready' | 'blocked' | 'expired' | 'revoked' | 'withdraw_only'; canRevoke?: boolean; username?: string };
type Action = 'status' | 'open' | 'confirm' | 'revoke';
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
const supported = new Set(['missing', 'ready', 'blocked', 'expired', 'revoked', 'withdraw_only']);

export default function PlayerParentTelegram({ playerId, withdrawOnly }: { playerId: string; withdrawOnly: boolean }) {
  const [contact, setContact] = useState<Contact | null>(null);
  const [editing, setEditing] = useState(false);
  const [username, setUsername] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(false);
  const lock = useRef(false);
  const request = async (action: Action, handle?: string): Promise<Contact | null> => {
    const r = await supabase.rpc('player_manual_telegram_contact', {
      p_player: playerId, p_action: action, ...(handle ? { p_username: handle, p_confirmed: true } : {}),
    });
    if (r.error) throw r.error;
    const result = r.data as Contact | null;
    if (!result || !supported.has(result.state)) return null;
    return result;
  };
  useEffect(() => {
    live.current = true;
    let current = true;
    void request('status').then(r => { if (current) setContact(r); }).catch(() => { if (current) setContact(null); });
    return () => { current = false; live.current = false; };
  }, [playerId]); // parent keys to the current player

  const run = async (action: Action) => {
    if (lock.current) return;
    lock.current = true;
    setError('');
    setBusy(true);
    try {
      const result = await request(action, action === 'confirm' ? username : undefined);
      if (!live.current) return;
      setContact(result);
      if (action === 'confirm' && result?.state === 'ready') {
        setEditing(false); setUsername(''); setConfirmed(false);
      }
      if (action === 'open' && result?.state === 'ready') {
        if (!result.username || !USERNAME.test(result.username)) {
          setContact(null);
          setError(tr('Не удалось проверить контакт родителя. Telegram не открыт.'));
          return;
        }
        // Open exactly the server's current contact, with no draft text or message.
        const url = `https://t.me/${result.username}`;
        const app = tgApp();
        if (app?.openTelegramLink) app.openTelegramLink(url);
        else window.location.assign(url);
      }
    } catch {
      if (live.current) {
        if (action === 'open') setContact(null);
        setError(tr('Не удалось проверить или сохранить контакт родителя.'));
      }
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  };

  if ((!contact && !error) || (withdrawOnly && !contact?.canRevoke)) return null; // unauthorized, absent, or no former contact to withdraw
  const revokeOnly = withdrawOnly || contact?.state === 'withdraw_only';
  return (
    <section className="ks-card" aria-label={tr('Telegram родителя')}>
      <strong>{tr('Telegram родителя')}</strong>
      {contact?.state === 'ready' && <p className="ks-muted">{tr('Контакт подтвержден родителем и внесен администратором. Telegram не проверял адрес.')}</p>}
      {contact?.state === 'missing' && <p className="ks-muted">{tr('Подтвержденного контакта нет.')}</p>}
      {contact?.state === 'expired' && <p className="ks-muted">{tr('Подтвердите актуальность контакта у родителя заново.')}</p>}
      {contact?.state === 'revoked' && <p className="ks-muted">{tr('Контакт отозван.')}</p>}
      {contact?.state === 'blocked' && <p className="ks-muted">{tr('Контакт недоступен: проверьте согласие и данные о родителях.')}</p>}
      {error && <p role="alert">{error}</p>}
      {editing && contact && contact.state !== 'blocked' && !revokeOnly && (
        <>
          <label className="field">{tr('Имя пользователя личного Telegram')}
            <input autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={33} value={username}
              onChange={e => { setUsername(e.target.value); setConfirmed(false); }} disabled={busy} />
          </label>
          <label className="ks-line" style={{ justifyContent: 'flex-start', flexWrap: 'nowrap', margin: '12px 0' }}>
            <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} />
            <span>{tr('Родитель лично подтвердил этот адрес и разрешил клубу писать ему в Telegram.')}</span>
          </label>
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !confirmed || !USERNAME.test(username.trim().replace(/^@/, ''))}
              onClick={() => void run('confirm')}>{tr('Сохранить контакт')}</button>
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setEditing(false); setUsername(''); setConfirmed(false); }}>{tr('Отмена')}</button>
          </div>
        </>
      )}
      <div className="ks-btns" style={{ flexWrap: 'wrap' }}>
        {!editing && contact?.state === 'ready' && !revokeOnly && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run('open')}>{tr('Написать в Telegram')}</button>}
        {!editing && contact && contact.state !== 'blocked' && !revokeOnly && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setEditing(true)}>{tr('Указать контакт')}</button>}
        {!editing && contact?.canRevoke && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run('revoke')}>{tr('Отозвать контакт')}</button>}
        {!contact && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run('status')}>{tr('Повторить')}</button>}
      </div>
    </section>
  );
}
