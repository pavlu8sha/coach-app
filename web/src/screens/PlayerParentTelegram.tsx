import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { tgApp } from '../lib/telegram';

type Contact = { club_id: string; state: 'missing' | 'ready' | 'blocked' | 'expired' | 'revoked' | 'withdraw_only' | 'stale'; canRevoke?: boolean; username?: string; source_version?: string };
type Action = 'status' | 'open' | 'confirm' | 'revoke';
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
const SOURCE = /^[a-f0-9]{64}$/;
const RESERVED = new Set(['share','proxy','login','addstickers','addemoji','joinchat','setlanguage','confirmphone','boost','invoice','nft','gifts','premium','addlist','contact','folder','telegram','telegramfaq']);
const validName = (name: unknown): name is string => typeof name === 'string' && USERNAME.test(name) && !RESERVED.has(name.toLowerCase());
const supported = new Set(['missing', 'ready', 'blocked', 'expired', 'revoked', 'withdraw_only', 'stale']);

const ALWAYS_ACTIVE = () => true;

export default function PlayerParentTelegram({ playerId, withdrawOnly, expectedActor, expectedClub, activeView = ALWAYS_ACTIVE }: { playerId: string; withdrawOnly: boolean; expectedActor: string; expectedClub: string; activeView?: () => boolean }) {
  const [contact, setContact] = useState<Contact | null>(null);
  const [editing, setEditing] = useState(false);
  const [username, setUsername] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(false);
  const lock = useRef(false);
  const epoch = useRef(0);
  const actor = useRef<string | null | undefined>(undefined);
  const active = useRef<AbortController | null>(null);
  const begin = () => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const key = ++epoch.current;
    return { signal: controller.signal, current: () => live.current && activeView() && key === epoch.current &&
      active.current === controller && !controller.signal.aborted };
  };
  const request = async (scope: ReturnType<typeof begin>, action: Action, handle?: string, source?: string): Promise<Contact | null> => {
    if (!expectedActor || !expectedClub || !scope.current()) return null;
    const before = await supabase.auth.getUser();
    if (!scope.current()) return null;
    const uid = before.data.user?.id;
    if (before.error || !uid || expectedActor !== uid || (actor.current !== undefined && actor.current !== uid)) throw new Error('forbidden');
    actor.current = uid;
    const session = await supabase.auth.getSession();
    if (!scope.current()) return null;
    const token = session.data.session?.access_token;
    if (session.error || session.data.session?.user?.id !== uid || typeof token !== 'string' || !token) throw new Error('forbidden');
    const pinned = await supabase.auth.getUser(token);
    if (!scope.current()) return null;
    if (pinned.error || pinned.data.user?.id !== uid) throw new Error('forbidden');
    // The route's explicitly verified club is part of the server authorization.
    // A same-UID club change cannot reuse the old route or an unattested response.
    const verifyProfile = async () => {
      const p = await supabase.from('users').select('id,club_id,is_admin').eq('id', uid)
        .setHeader('Authorization', `Bearer ${token}`).abortSignal(scope.signal).maybeSingle();
      if (!scope.current()) return false;
      if (p.error || p.data?.id !== uid || p.data.club_id !== expectedClub || p.data.is_admin !== true) throw new Error('forbidden');
      return true;
    };
    if (!await verifyProfile() || !scope.current()) return null;
    const r = await supabase.rpc('player_manual_telegram_contact', {
      p_player: playerId, p_club: expectedClub, p_action: action, ...(handle ? { p_username: handle, p_confirmed: true, p_source_version: source } : {}),
    }).setHeader('Authorization', `Bearer ${token}`).abortSignal(scope.signal);
    if (!scope.current()) return null;
    const after = await supabase.auth.getUser();
    if (!scope.current()) return null;
    if (after.error || after.data.user?.id !== uid) throw new Error('forbidden');
    if (r.error) throw r.error;
    if (!await verifyProfile() || !scope.current()) return null;
    const result = r.data as Contact | null;
    if (!result || result.club_id !== expectedClub) throw new Error('forbidden');
    if (!supported.has(result.state)) return null;
    return result;
  };
  useEffect(() => {
    live.current = true;
    const sub = supabase.auth.onAuthStateChange?.((event,session) => {
      const next = session?.user?.id ?? null;
      if (event === 'INITIAL_SESSION' && actor.current === undefined) { actor.current = next; return; }
      if (next !== actor.current || event === 'SIGNED_OUT') {
        actor.current = next; epoch.current++; active.current?.abort(); active.current = null;
        lock.current = false; setContact(null); setEditing(false); setUsername(''); setConfirmed(false); setBusy(false); setError('');
      }
    });
    const scope = begin();
    void request(scope, 'status').then(r => { if (scope.current()) setContact(r ? { club_id: r.club_id, state: r.state, canRevoke: r.canRevoke, source_version: r.source_version } : null); }).catch(() => { if (scope.current()) setContact(null); });
    return () => { epoch.current++; active.current?.abort(); active.current = null; live.current = false; lock.current = false; sub?.data.subscription.unsubscribe(); };
  }, [playerId, activeView, expectedActor, expectedClub]); // parent keys to the current player

  const run = async (action: Action, beginEdit = false) => {
    if (lock.current || !activeView()) return;
    if (action === 'confirm' && (!confirmed || !validName(username.trim().replace(/^@/, '')) || !SOURCE.test(contact?.source_version ?? ''))) return;
    lock.current = true;
    const scope = begin();
    setError('');
    setBusy(true);
    try {
      const result = await request(scope, action, action === 'confirm' ? username : undefined, contact?.source_version);
      if (!scope.current()) return;
      setContact(result ? { club_id: result.club_id, state: result.state, canRevoke: result.canRevoke, source_version: result.source_version } : null);
      if (beginEdit && result && result.state !== 'blocked' && result.state !== 'withdraw_only' && SOURCE.test(result.source_version ?? '')) { setUsername(''); setConfirmed(false); setEditing(true); }
      if (action === 'confirm' && result && ['ready', 'stale', 'blocked'].includes(result.state)) {
        setEditing(false); setUsername(''); setConfirmed(false);
      }
      if (action === 'open' && result?.state === 'ready') {
        if (!validName(result.username)) {
          setContact(null);
          setError(tr('Не удалось проверить контакт родителя. Telegram не открыт.'));
          return;
        }
        // Open exactly the server's current contact, with no draft text or message.
        const url = `https://t.me/${result.username}`;
        const app = tgApp();
        if (!scope.current()) return;
        if (app?.openTelegramLink) app.openTelegramLink(url);
        else window.location.assign(url);
      }
    } catch {
      if (scope.current()) {
        if (action === 'open') setContact(null);
        setError(tr('Не удалось проверить или сохранить контакт родителя.'));
      }
    } finally {
      if (scope.current()) { lock.current = false; setBusy(false); }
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
      {contact?.state === 'stale' && <p role="alert">{tr('Контакт или согласие изменились. Проверьте адрес у родителя и подтвердите заново.')}</p>}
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
            <button type="button" className="ks-btn" disabled={busy || !confirmed || !validName(username.trim().replace(/^@/, ''))}
              onClick={() => void run('confirm')}>{tr('Сохранить контакт')}</button>
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setEditing(false); setUsername(''); setConfirmed(false); }}>{tr('Отмена')}</button>
          </div>
        </>
      )}
      <div className="ks-btns" style={{ flexWrap: 'wrap' }}>
        {!editing && contact?.state === 'ready' && !revokeOnly && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run('open')}>{tr('Написать в Telegram')}</button>}
        {!editing && contact && contact.state !== 'blocked' && !revokeOnly && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run('status', true)}>{tr('Указать контакт')}</button>}
        {!editing && contact?.canRevoke && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run('revoke')}>{tr('Отозвать контакт')}</button>}
        {!contact && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run('status')}>{tr('Повторить')}</button>}
      </div>
    </section>
  );
}
