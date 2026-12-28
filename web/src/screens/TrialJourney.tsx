import { clubCity, clubDay, intlZone } from '../lib/clubTime';
import { type ReactNode, useEffect, useState } from 'react';
import { lang, tr } from '../i18n';
import { ClubLink } from '../ui/ClubLinks';
import { consentFor } from '../lib/consent';
import { useClub } from '../lib/clubProfile';
import ClubTextPending from '../ui/ClubTextPending';
import { supabase } from '../lib/supabase';
import { genericKnown, userError } from '../lib/userError';
import { useNav, useNavStore, useSubEntry } from '../nav';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { BackNav } from '../ui/nav';
import Privacy from './Privacy';
import TrialForm from './TrialForm';

const stages = {
  initial: tr('Клуб подбирает группу'),
  offered: tr('Приглашение на пробную'),
  confirmed: tr('Время подтверждено'),
  reschedule: tr('Нужно новое время'),
  present: tr('Тренировка состоялась'),
  absent: tr('Пропуск тренировки'),
  accepted: tr('Клуб приглашает вступить'),
  ready: tr('Анкета на проверке'),
  enrolled: tr('Игрок зачислен'),
  closed: tr('Заявка закрыта'),
};
export interface Trial {
  id: string; revision: number; stage: keyof typeof stages; full_name: string; birth_year: number | null;
  starts_at: string | null; instructions: string | null; group_name?: string;
  status?: string; created_at?: string; link_state?: string; applicant_name?: string; applicant_birth?: string;
  club_id?: string; trial_group?: string; telegram_id?: number | null; consent_at?: string | null;
}

export const errorText = (e: unknown) => userError(e, m =>
  m.includes('reason required') ? tr('Напишите причину отказа.')
  : m.includes('closed by family') ? tr('Эту заявку закрыла семья или неизвестно, кто ее закрыл. Попросите семью отправить новую.')
  : m.includes('active trial exists') ? tr('У семьи уже есть открытая заявка на этого ребенка.')
  : m.includes('invalid group') ? tr('Выберите группу. Для анкеты нужна заявка с согласием семьи.')
  : /refresh trial|check link/.test(m) ? tr('Заявка изменилась. Обновите список.')
  : m.includes('invalid invitation') ? tr('Проверьте группу, будущее время и адрес. Для приглашения нужна заявка с согласием.')
  : m.includes('invalid profile') ? tr('Проверьте имя и год рождения по заявке.')
  : m.includes('check existing') ? tr('Сверьте карточку игрока, дату рождения и группу в реестре.')
  : m.includes('invalid joined') ? tr('Выберите дату от дня пробной или заявки до сегодняшнего дня.')
  : genericKnown(m));

type Option = { id: string; name: string; other?: string };
const day = (d: Date) => clubDay(d);

export function TrialJourney({ row, admin = false, compact = false, contactAction, reload }: { row: Trial; admin?: boolean; compact?: boolean; contactAction?: ReactNode; reload: () => void }) {
  const nav = useNav();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [groups, setGroups] = useState<Option[]>([]);
  const [players, setPlayers] = useState<Option[] | null>(null);
  const [group, setGroup] = useState(row.trial_group ?? '');
  const [time, setTime] = useState('');
  const [instructions, setInstructions] = useState(row.instructions ?? '');
  const [name, setName] = useState(row.applicant_name ?? row.full_name);
  const [birth, setBirth] = useState(row.applicant_birth ?? '');
  const [player, setPlayer] = useState('');
  const [verified, setVerified] = useState(false);
  const [joined, setJoined] = useState(day(new Date()));
  const [agreed, setAgreed] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');
  const [admitting, setAdmitting] = useState(false);
  const c = consentFor(useClub(), lang()); // null, пока паспорт клуба не загружен
  const s = row.stage;
  const start = row.starts_at && new Date(row.starts_at);
  const future = !!start && start.getTime() > Date.now();
  const manual = admin && s === 'initial' && (!row.telegram_id || !row.consent_at);
  const matchesName = (input: string) => input.trim().replace(/\s+/g, ' ').toLowerCase();
  const canInvite = admin && !manual && ['initial','offered','confirmed','reschedule','absent','present'].includes(s);
  // Прием без состоявшейся пробной (#793): сервер пускает только после контакта с семьей.
  const canAdmit = admin && !manual && (s === 'reschedule' || s === 'absent' || (s === 'initial' && row.status === 'contacted'));

  useEffect(() => {
    if (!admin || !row.club_id || (!editing && !admitting && s !== 'ready')) return;
    let active = true;
    async function load() {
      if (editing || admitting) {
        const g = await supabase.from('groups').select('id,name').eq('club_id', row.club_id).order('name');
        if (g.error) throw g.error;
        if (active) setGroups(g.data ?? []);
      }
      if (s === 'ready') {
        const p = await supabase.from('players').select('id,full_name,group_id,groups(name)').eq('club_id', row.club_id)
          .eq('birth_date', row.applicant_birth).eq('status', 'active');
        if (p.error) throw p.error;
        if (active) setPlayers(((p.data ?? []) as unknown as { id: string; full_name: string; group_id: string | null; groups?: { name: string } | null }[])
          .map(x => ({ id: x.id, name: x.full_name, other: x.group_id === row.trial_group ? undefined : x.groups?.name ?? tr('без группы') })));
      }
    }
    void load().catch(e => { if (active) setError(errorText(e)); });
    return () => { active = false; };
  }, [admin, editing, admitting, row.club_id, row.trial_group, row.applicant_birth, s]);

  const move = async (action: string, details: Record<string, string> = {}) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await supabase.rpc('trial_move', { i: row.id, rev: row.revision, action, details });
      if (r.error) throw r.error;
      reload();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const button = (label: string, action: string, details = {}, disabled = false, secondary = false) =>
    <button type="button" className={'ks-btn' + (secondary ? ' secondary' : '')} disabled={busy || disabled}
      onClick={() => void move(action, details)}>{label}</button>;

  // Compact admin cards use the same guards and operations as the full journey.
  // The family inbox never passes compact or renders these staff-only actions.
  const deferInvite = compact && admin && (!!contactAction || s === 'offered' || s === 'confirmed' || s === 'present');
  const inviteControls = <>
    {canInvite && <button type="button" className={'ks-btn' + (compact && !deferInvite ? '' : ' secondary')} disabled={busy} onClick={() => setEditing(!editing)}>
      {editing ? tr('Отмена') : s === 'initial' ? tr('Пригласить на пробную') : s === 'present' ? tr('Пригласить еще на одну пробную') : tr('Предложить другое время')}</button>}
    {editing && <div className="trial-flow">
      <label className="field">{tr('Группа')}<select value={group} onChange={e => setGroup(e.target.value)}>
        <option value="">{tr('Выберите группу')}</option>
        {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select></label>
      <label className="field">{tr('Дата и время ({city})', { city: clubCity() })}<input type="datetime-local" value={time} onChange={e => setTime(e.target.value)} /></label>
      <ExpandableTextarea label={tr('Адрес и что взять с собой')} rows={3} maxLength={300} value={instructions} onChange={setInstructions} />
      <small>{tr('Проверьте наличие места. Новое приглашение заменит прежнее.')}</small>
      {button(tr('Отправить приглашение'), 'invite', { group, time, instructions }, !group || !time || !instructions.trim())}
    </div>}
  </>;
  const cancelAction = admin && (s === 'offered' || (s === 'confirmed' && future)) && button(tr('Отменить занятие'), 'cancel', {}, false, true);
  const absentAction = admin && s === 'confirmed' && !future && button(tr('Пропуск'), 'absent', {}, false, true);
  const correctAction = admin && s === 'ready' && button(tr('Вернуть анкету на исправление'), 'correct', {}, false, true);
  const admitAction = canAdmit && <>
    <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setAdmitting(!admitting)}>{admitting ? tr('Отмена') : tr('Принять без пробной')}</button>
    {admitting && <div className="trial-flow">
      <label className="field">{tr('Группа для зачисления')}<select value={group} onChange={e => setGroup(e.target.value)}>
        <option value="">{tr('Выберите группу')}</option>
        {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select></label>
      <small>{tr('Семья получит приглашение вступить и заполнит анкету. Затем вы сверите ее и оформите игрока.')}</small>
      {button(tr('Открыть анкету семье'), 'accept', { group }, !group)}
    </div>}
  </>;
  const closeAction = s !== 'enrolled' && s !== 'closed' && (closing ? <>
      {admin && <ExpandableTextarea label={tr('Причина отказа')} rows={2} maxLength={300} value={reason} onChange={setReason} />}
      {admin && <small>{tr('Причину видят только администраторы. Она останется в истории.')}</small>}
      {admin ? button(tr('Подтвердить закрытие заявки'), 'reject', { reason: reason.trim() }, !reason.trim()) : button(tr('Подтвердить закрытие заявки'), 'withdraw')}
      <button type="button" className="link-btn" disabled={busy} onClick={() => setClosing(false)}>{tr('Отмена')}</button>
    </> : <button type="button" className="link-btn" disabled={busy} onClick={() => setClosing(true)}>{admin ? tr('Отклонить заявку') : tr('Отозвать заявку')}</button>);
  const hasExtras = (deferInvite && canInvite) || cancelAction || admitAction || absentAction || correctAction || closeAction;

  return <div className="trial-flow">
    <strong>{stages[s]}</strong>
    {start && s !== 'closed' && s !== 'reschedule' && <>
      <div>{row.group_name ?? groups.find(g => g.id === row.trial_group)?.name} · {start.toLocaleString(lang(), { timeZone: intlZone(), dateStyle: 'medium', timeStyle: 'short' })} ({clubCity()})</div>
      {['confirmed','offered'].includes(s) && <div>{row.instructions}</div>}
    </>}
    {manual && <p className="ks-muted">{tr('Свяжитесь с семьей вручную. Попросите взрослого войти в KicksApp и отправить новую заявку с согласием. Данные старой заявки не переносятся.')}</p>}
    {admin && contactAction}
    {!deferInvite && inviteControls}
    {!admin && s === 'offered' && (future ? button(tr('Подтвердить время'), 'confirm') : <p>{tr('Время приглашения истекло.')}</p>)}
    {!admin && (s === 'offered' || s === 'confirmed') && button(tr('Попросить другое время'), 'reschedule', {}, false, true)}
    {!compact && admitAction}
    {!compact && cancelAction}
    {admin && s === 'confirmed' && !future && <>
      {button(tr('Был на тренировке'), 'present')}
      {!compact && absentAction}
    </>}
    {admin && s === 'present' && button(tr('Берем!'), 'accept')}
    {!admin && s === 'accepted' && <>
      <label className="field">{tr('Имя и фамилия латиницей')}<input maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="field">{tr('Дата рождения')} ({row.birth_year})<input type="date" value={birth} min={row.birth_year + '-01-01'} max={row.birth_year + '-12-31'} onChange={e => setBirth(e.target.value)} /></label>
      {button(tr('Хотим вступить — отправить анкету'), 'apply', { name, birth }, name.trim().length < 3 || Number(birth.slice(0,4)) !== row.birth_year)}
    </>}
    {admin && s === 'ready' && <>
      <b>{row.applicant_name} · {row.applicant_birth}</b>
      <label className="field">{tr('Сверьте игрока по имени и дате рождения')}<select value={player} onChange={e => { setPlayer(e.target.value); setVerified(false); }}>
        <option value="">{tr('Выберите карточку')}</option>
        {players?.map(p => <option key={p.id} value={p.id} disabled={matchesName(p.name) !== matchesName(row.applicant_name ?? '')}>{p.other ? `${p.name} · ${p.other}` : p.name}</option>)}
        <option value="new">{tr('Проверено, создать нового игрока')}</option>
      </select></label>
      {player === 'new' && <label className="field">{tr('Дата вступления')}<input type="date" min={start ? day(start) : row.created_at ? day(new Date(row.created_at)) : undefined} max={day(new Date())} value={joined} onChange={e => setJoined(e.target.value)} /></label>}
      {players?.find(p => p.id === player)?.other && <small>{tr('Ребенок уже занимается: {group}. Заявка не изменит его группу.', { group: players.find(p => p.id === player)!.other! })}</small>}
      {player && player !== 'new' && <label className="check">
        <input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} />
        {tr('Подтверждаю, что имя, дата рождения и группа относятся к этому ребенку.')}
      </label>}
      {button(tr('Оформить в группу'), 'enroll', { player: player === 'new' ? '' : player, joined, verified: String(verified) },
        !players || !player || (player === 'new' ? !joined : !verified))}

      {!compact && correctAction}
    </>}
    {!admin && s === 'enrolled' && (!row.link_state ? !c ? <ClubTextPending /> : <>
      <label className="check agree"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
        <span>{c.agree[0]}<button type="button" className="link-btn" onClick={() => nav.push('policy')}>{c.agree[1]}</button>{c.agree[2]}</span>
      </label>
      {button(tr('Запросить доступ к профилю'), 'link', { consent: c.version }, !agreed)}
    </> : <span>{row.link_state === 'linked' ? tr('Профиль подключен') : row.link_state === 'pending' ? tr('Запрос отправлен') : tr('Проверьте статус запроса в кабинете родителя.')}</span>)}
    {admin && compact ? hasExtras && <details>
      <summary className="ks-disclosure">{tr('Другие действия')}</summary>
      <div className="trial-flow">
        {deferInvite && inviteControls}
        {admitAction}
        {cancelAction}
        {absentAction}
        {correctAction}
        {closeAction}
      </div>
    </details> : closeAction}
    {error && <div role="alert">{error} <button type="button" className="link-btn" onClick={reload}>{tr('Обновить')}</button></div>}
  </div>;
}

export function TrialInbox({ allowNewTrial = true }: { allowNewTrial?: boolean } = {}) {
  const nav = useNav();
  const store = useNavStore();
  const policy = Boolean(useSubEntry('policy'));
  const formEntry = useSubEntry('trial.new');
  // Режим задает экран, открывший список, а не параметры стека. Старый маршрут не может открыть форму.
  const form = allowNewTrial ? formEntry : null;
  const [rows, setRows] = useState<Trial[] | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const reload = () => setVersion(v => v + 1);
  useEffect(() => {
    if (allowNewTrial || !formEntry) return;
    // StrictMode может запустить эффект повторно: удаляем только существующую запись и ее потомков.
    const entries = store.entries(nav.root);
    const index = entries.findIndex(entry => entry.id === formEntry.id);
    for (let i = entries.length - 1; index > 0 && i >= index; i--) store.back(nav.root);
  }, [allowNewTrial, formEntry, nav.root, store]);
  useEffect(() => {
    if (form) return;
    let active = true;
    setError('');
    setRows(null);
    async function load() {
      const r = await supabase.rpc('my_trials');
      if (r.error) throw r.error;
      if (active) setRows(r.data ?? []);
    }
    void load().catch(e => { if (active) setError(errorText(e)); });
    return () => { active = false; };
  }, [version, form]);
  if (policy && !formEntry) return <Privacy onBack={() => nav.back()} />;
  return <main className="page">
    <BackNav managed onBack={() => nav.back()} />
    {form ? <TrialForm startOpen journey restartFrom={form.params.restartFrom} /> : <>
      <h1>{tr('Мои заявки')}</h1>
      {allowNewTrial && rows && !rows.length && <button type="button" className="ks-btn" onClick={() => nav.push('trial.new')}>{tr('Записаться на пробную')}</button>}
      <button type="button" className="link-btn" onClick={reload}>{tr('Обновить')}</button>
      {error ? <p role="alert">{error}</p> : !rows ? <p>{tr('Загрузка…')}</p> : !rows.length && <p>{tr('Заявок нет')}</p>}
      {rows?.map(row => <section key={row.id} className="ks-card">
        <h2>{row.full_name} · {row.birth_year}</h2>
        <TrialJourney row={row} reload={reload} />
        {allowNewTrial && row.stage === 'closed' && <button type="button" className="ks-btn secondary" onClick={() => nav.push('trial.new', { restartFrom: row.id })}>{tr('Подать новую заявку')}</button>}
      </section>)}
      {allowNewTrial && !!rows?.length && <button type="button" className="ks-btn secondary" onClick={() => nav.push('trial.new')}>{tr('Записать еще одного ребенка')}</button>}
      <ClubLink kind="adminChat" className="ks-btn secondary">{tr('Написать администратору')}</ClubLink>
    </>}
  </main>;
}
