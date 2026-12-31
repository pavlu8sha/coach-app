import { useEffect, useRef, useState } from 'react';
import { errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';
import { loadLinkReminders, sendLinkReminder, type LinkReminder, type LinkReminders, type ReminderBlock } from '../lib/linkReminders';

interface U { id: string; display_name: string | null; telegram_id: string | null; chosen_role: string | null; is_admin: boolean }
interface G { user_id: string; player_id: string }
interface Pl { id: string; full_name: string; group_id: string | null }
interface Rq { user_id: string; player_id: string }

interface UnknownUser extends U { linked_count: number; pending_count: number }
interface Data { users: U[]; unknownUsers: UnknownUser[]; guards: G[]; players: Pl[]; reqs: Rq[]; groups: Record<string, string>; coveredPlayers: string[] }
class InvalidRoster extends Error {}
const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const id = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
const nullableString = (x: unknown): x is string | null => x === null || typeof x === 'string';
const user = (x: unknown): x is U => obj(x) && id(x.id) && nullableString(x.display_name) &&
  (x.telegram_id === null || (typeof x.telegram_id === 'string' && /^-?\d+$/.test(x.telegram_id))) &&
  (x.chosen_role === null || ['parent', 'coach', 'guest', 'child'].includes(String(x.chosen_role))) && x.is_admin === false;
const diagnostic = (x: unknown): x is UnknownUser => user(x) && obj(x) &&
  typeof x.linked_count === 'number' && Number.isSafeInteger(x.linked_count) && x.linked_count >= 0 &&
  typeof x.pending_count === 'number' && Number.isSafeInteger(x.pending_count) && x.pending_count >= 0;
const pair = (x: unknown): x is G => obj(x) && id(x.user_id) && id(x.player_id);
const player = (x: unknown): x is Pl => obj(x) && id(x.id) && typeof x.full_name === 'string' && (x.group_id === null || id(x.group_id));
const group = (x: unknown): x is { id: string; name: string } => obj(x) && id(x.id) && typeof x.name === 'string';
function rows<T>(x: unknown, check: (y: unknown) => y is T, key: (y: T) => string): T[] {
  if (!Array.isArray(x) || !x.every(check) || new Set(x.map(key)).size !== x.length) throw new InvalidRoster();
  return x;
}
function parse(x: unknown, actor: string): Data {
  if (!obj(x) || x.actor_id !== actor || !id(x.club_id)) throw new InvalidRoster();
  const users = rows(x.users, user, r => r.id);
  const unknownUsers = rows(x.unknown_users, diagnostic, r => r.id);
  const guards = rows(x.guards, pair, r => r.user_id + '|' + r.player_id);
  const reqs = rows(x.reqs, pair, r => r.user_id + '|' + r.player_id);
  const players = rows(x.players, player, r => r.id);
  const groups = rows(x.groups, group, r => r.id);
  const coveredPlayers = rows(x.covered_players, id, r => r);
  const scoped = new Set(users.map(u => u.id));
  const active = new Set(players.map(p => p.id));
  const covered = new Set(coveredPlayers);
  const groupIds = new Set(groups.map(g => g.id));
  if (unknownUsers.some(u => scoped.has(u.id)) || [...guards, ...reqs].some(g => !scoped.has(g.user_id)) ||
      coveredPlayers.some(p => !active.has(p)) || guards.some(g => active.has(g.player_id) && !covered.has(g.player_id)) ||
      players.some(p => p.group_id !== null && !groupIds.has(p.group_id))) throw new InvalidRoster();
  return { users, unknownUsers, guards, reqs, players, groups: Object.fromEntries(groups.map(g => [g.id, g.name])), coveredPlayers };
}

// Почему напомнить нельзя (docs/LINK_REMINDER_ACCEPTANCE.md, Н3, Н4, Н6); функция, чтобы tr() брал выбранный язык
const blockText = (b: ReminderBlock): string => ({
  linked: tr('Ребенок уже привязан.'),
  no_consent: tr('Ребенок привязан, но согласие родителя не действует.'),
  pending: tr('Заявка уже пришла и ждет подтверждения.'),
  notifications_off: tr('Уведомления бота отключены: напишите лично.'),
  bot_closed: tr('Бот не может написать этому человеку: напишите лично.'),
  recent: tr('Напоминать можно раз в сутки.'),
}[b]);
const stateText = (s: LinkReminder['last_state']): string | null =>
  s === null ? null : s === 'pending' ? tr('Напоминание в очереди') : s === 'sent' ? tr('Напоминание отправлено') : tr('Напоминание не отправлено');

// Кто из родителей уже вошел в приложение и привязал ребенка, а кто еще нет; и дети без привязанного родителя. Только для администратора.
export default function ParentsRoster() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [rem, setRem] = useState<LinkReminders | 'loading' | 'error' | null>(null); // null: функций в базе еще нет, кнопок нет
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const keys = useRef(new Map<string, string>()); // ключ запроса живет до ответа базы: повтор после сбоя не создаст второе сообщение
  const { ask, dialog } = useConfirm();

  const seq = useRef(0);
  const actor = useRef<string | null>(null);

  useEffect(() => {
    const sub = supabase.auth.onAuthStateChange?.((event, session) => {
      if (event === 'INITIAL_SESSION') return;
      const next = session?.user?.id ?? null;
      if (next !== actor.current) {
        actor.current = next;
        seq.current++;
        setData(null); setError(null); setRem(null); setMsg(null); keys.current.clear();
        setReload(n => n + 1);
      }
    });
    return () => { seq.current++; sub?.data.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    const n = ++seq.current;
    void (async () => {
      try {
        const before = await supabase.auth.getUser();
        if (n !== seq.current) return;
        const uid = before.data.user?.id;
        if (before.error || !uid) throw new InvalidRoster();
        actor.current = uid;
        // Напоминания дополняют список: читаем их рядом, но сам список их не ждет (#1498).
        setRem('loading');
        const extra = loadLinkReminders();
        const res = await supabase.rpc('parents_roster_snapshot');
        if (n !== seq.current) return;
        const after = await supabase.auth.getUser();
        if (n !== seq.current) return;
        if (after.error || after.data.user?.id !== uid) throw new InvalidRoster();
        if (res.error) { setData(null); setError(errMsg(res.error)); return; }
        setData(parse(res.data, uid));
        const reminders = await extra;
        if (n !== seq.current) return;
        // Пока ждали, мог войти другой человек: чужие напоминания не показываем.
        const now = await supabase.auth.getUser().catch(() => null);
        if (n === seq.current) setRem(now && !now.error && now.data.user?.id === uid ? reminders : 'error');
      } catch (e) {
        if (n === seq.current) {
          setData(null);
          setError(e instanceof InvalidRoster
            ? tr('Данные не удалось получить. Повтори попытку.')
            : errMsg(e));
        }
      }
    })();
    return () => { seq.current++; };
  }, [reload]);

  if (error) return <Failure title={tr('Не удалось загрузить родителей')} text={error} onRetry={() => { setError(null); setData(null); setReload(n => n + 1); }} />;
  if (!data) return <Loading />;
  const name = (id: string) => data.players.find(x => x.id === id)?.full_name ?? tr('ребенок');
  // родители: выбравшие роль «Родитель», либо уже с детьми или запросом; тренеров и гостей без детей не показываем
  const kids = (uid: string) => data.guards.filter(g => g.user_id === uid).map(g => name(g.player_id));
  const asked = (uid: string) => data.reqs.filter(r => r.user_id === uid).map(r => name(r.player_id));
  const parents = data.users.filter(x => x.chosen_role === 'parent' || kids(x.id).length > 0 || asked(x.id).length > 0);
  const linked = parents.filter(x => kids(x.id).length > 0).sort((a, b) => (a.display_name ?? '').localeCompare(b.display_name ?? '', 'ru'));
  const notLinked = parents.filter(x => kids(x.id).length === 0).sort((a, b) => (a.display_name ?? '').localeCompare(b.display_name ?? '', 'ru'));
  const withParent = new Set(data.coveredPlayers);
  const orphans = data.players.filter(p => !withParent.has(p.id)).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const label = (x: U) => x.display_name ?? (x.telegram_id === null ? tr('Без имени') : `Telegram ${x.telegram_id}`);

  const remOf = (uid: string) => (rem && typeof rem === 'object' ? rem.parents.get(uid) : undefined);
  const refresh = async (n: number) => {
    const next = await loadLinkReminders();
    if (n === seq.current) setRem(next);
  };
  const remind = async (x: U) => {
    if (busy || !rem || typeof rem !== 'object') return;
    const n = seq.current;
    setMsg(null);
    if (!(await ask({ title: tr('Напомнить: {x}?', { x: label(x) }), note: rem.text, confirmLabel: tr('Отправить') })) || n !== seq.current) return;
    setBusy(true);
    try {
      const key = keys.current.get(x.id) ?? crypto.randomUUID();
      keys.current.set(x.id, key);
      const r = await sendLinkReminder(x.id, key);
      if (n !== seq.current) return;
      keys.current.delete(x.id);
      setMsg(r.sent ? { ok: true, text: tr('Напоминание поставлено в очередь: {x}', { x: label(x) }) }
        : { ok: false, text: `${tr('Не отправлено: {x}.', { x: label(x) })} ${r.block ? blockText(r.block) : ''}`.trim() });
      if (r.sent || r.block === 'recent') await refresh(n);
      else setReload(v => v + 1); // состояние родителя изменилось: перечитываем весь список
    } catch (e) {
      if (n === seq.current) setMsg({ ok: false, text: `${tr('Не удалось отправить. Повторите: второе сообщение не уйдет.')} ${errMsg(e)}` });
    } finally {
      setBusy(false);
    }
  };
  const linkRow = (x: U) => {
    const waiting = asked(x.id).length > 0;
    const m = waiting ? undefined : remOf(x.id);
    const note = m && [stateText(m.last_state), m.block && blockText(m.block)].filter(Boolean).join('. ').replace(/\.\. /g, '. ');
    return <ListRow key={x.id} avatar={label(x)} title={label(x)}
      sub={[waiting ? tr('Запрос ждет подтверждения: {x}', { x: asked(x.id).join(', ') }) : tr('Запроса нет'), ...(note ? [note] : [])]}
      end={waiting ? <Pill tone="warning">{tr('Ждет')}</Pill>
        : m && !m.block ? <button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} disabled={busy} aria-label={tr('Напомнить: {x}', { x: label(x) })} onClick={() => void remind(x)}>{tr('Напомнить')}</button>
        : <Pill tone="neutral">{tr('Не привязан')}</Pill>} />;
  };

  return (
    <>
      {dialog}
      <p className="muted">{tr('Родителей в приложении: {parentsN}. Привязали ребенка: {linkedN}. Еще нет: {notLinkedN}. Детей без привязанного родителя: {orphansN} из {playersN}.', { parentsN: parents.length, linkedN: linked.length, notLinkedN: notLinked.length, orphansN: orphans.length, playersN: data.players.length })}</p>
      <h3>{tr('Привязали ребенка ({n})', { n: linked.length })}</h3>
      {linked.length === 0 && <EmptyState icon="users" title={tr('Пока никого')} />}
      {linked.map(x => <ListRow key={x.id} avatar={label(x)} title={label(x)} sub={[kids(x.id).join(', ')]} end={<Pill tone="success">{tr('Привязан')}</Pill>} />)}
      <details className="ks-group">
        <summary><div className="ks-line"><b>{tr('Вошли, но ребенка не привязали')}</b><span className="muted">{notLinked.length}</span></div></summary>
        {notLinked.length === 0 && <EmptyState icon="users" title={tr('Таких нет')} />}
        {rem === 'loading' && <p className="muted" role="status">{tr('Загружаю напоминания…')}</p>}
        {rem === 'error' && <p className="muted">{tr('Напоминания не загрузились.')} <button type="button" className="ks-link" onClick={() => { setRem('loading'); void refresh(seq.current); }}>{tr('Повторить')}</button></p>}
        {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
        {notLinked.map(linkRow)}
      </details>
      {data.unknownUsers.length > 0 && <details className="ks-group">
        <summary><div className="ks-line"><b>{tr('Родители: клуб не определен')}</b><span className="muted">{data.unknownUsers.length}</span></div></summary>
        <p className="muted">{tr('Эти аккаунты не включены в итоги клуба; напоминания недоступны.')}</p>
        {data.unknownUsers.map(x => <ListRow key={x.id} avatar={label(x)} title={label(x)} sub={[tr('Клуб не определен')]} end={<Pill tone={x.linked_count ? 'success' : x.pending_count ? 'warning' : 'neutral'}>{tr(x.linked_count ? 'Привязан' : x.pending_count ? 'Ждет' : 'Не привязан')}</Pill>} />)}
      </details>}
      <h3>{tr('Дети без привязанного родителя ({n})', { n: orphans.length })}</h3>
      {orphans.length === 0 && <EmptyState icon="users" title={tr('У всех детей есть родитель')} />}
      {orphans.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} sub={[p.group_id ? data.groups[p.group_id] ?? '' : tr('без группы')]} />)}
    </>
  );
}
