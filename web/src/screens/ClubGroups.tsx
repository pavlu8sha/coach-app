import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDirtyGuard } from '../nav';
import { tr } from '../i18n';
import { groupHasSubscription } from '../lib/coach';
import { useBranchNames } from '../lib/branches';
import { useGroupOrder } from '../lib/groupOrder';
import { supabase } from '../lib/supabase';
import { genericKnown, userError } from '../lib/userError';
import { useConfirm } from '../ui/ConfirmSheet';
import { EmptyState, Pill, SwitchRow } from '../ui/components';
import { Failure, Loading } from './Message';
import { readPlannedTrials, type PlannedTrialGroup, type TrialPlanScope } from '../lib/plannedTrials';

// «Группы» (0421): создание и правка групп администратором клуба. Условия: docs/CLUB_OWNER_SETUP_ACCEPTANCE.md.
// Права, повтор названия и запрет переименования решает сервер; экран показывает его ответ.
export interface GroupRow { id: string; name: string; location: string | null; has_subscription: boolean | null; players: number; name_locked: boolean; can_delete: boolean }

const OTHER = '\u0000other'; // пункт «Другая площадка»: такого названия площадки не бывает

const errText = (e: unknown) => userError(e, m =>
  m.includes('group name taken') ? tr('Группа с таким названием уже есть.')
  : m.includes('group name in use') ? tr('У группы уже есть матчи, журнал тренировок или номера игроков: название не меняется.')
  : m.includes('group in use') ? tr('Группу нельзя удалить: в ней есть игроки или история.')
  : m.includes('bad group name') ? tr('Название группы: от 1 до 60 знаков.')
  : m.includes('bad location') ? tr('Название площадки не длиннее 60 знаков.')
  : genericKnown(m));

/** Вызов функции базы; сбой сети приходит как ошибка, а не как исключение. */
const call = async (fn: string, args?: Record<string, unknown>) => {
  try {
    return await supabase.rpc(fn, args);
  } catch (error) {
    return { data: null, error };
  }
};

function GroupForm({ group, branches, onSaved, onCancel }: { group: GroupRow | null; branches: readonly string[]; onSaved: () => void; onCancel: () => void }) {
  const { ask, dialog } = useConfirm();
  const init = { name: group?.name ?? '', location: group?.location ?? '', sub: group ? groupHasSubscription(group) : true };
  const [name, setName] = useState(init.name);
  const [location, setLocation] = useState(init.location);
  const [other, setOther] = useState(branches.length === 0);
  const [sub, setSub] = useState(init.sub);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDirtyGuard(name !== init.name || location !== init.location || sub !== init.sub);
  const options = init.location && !branches.includes(init.location) ? [init.location, ...branches] : [...branches];
  const id = group?.id ?? 'new';

  const run = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const r = await call(fn, args);
    setBusy(false);
    if (r.error) return setError(errText(r.error));
    onSaved();
  };
  const save = () => {
    if (!name.trim()) return setError(tr('Укажите название группы.'));
    // признак отправляется, только если его поменяли: у старых групп он может быть не задан
    void run('group_save', { p_group: group?.id ?? null, p_name: name, p_location: location, p_subscription: !group || sub !== init.sub ? sub : null });
  };
  const remove = async () => {
    if (!group) return;
    if (!(await ask({ title: tr('Удалить группу «{x}»?', { x: group.name }), note: tr('Вместе с ней удалятся ее расписание, цены и назначения тренеров. Отменить нельзя.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    void run('group_delete', { p_group: group.id });
  };

  return (
    <div className="ks-card">
      <h2 className="ks-section-title">{group ? tr('Изменить группу') : tr('Новая группа')}</h2>
      <label className="field">
        {tr('Название')}
        <input value={name} maxLength={60} disabled={group?.name_locked} onChange={e => setName(e.target.value)} placeholder={tr('Например: U10')} />
      </label>
      {group?.name_locked && <p className="muted">{tr('У группы уже есть матчи, журнал тренировок или номера игроков: название не меняется.')}</p>}
      {branches.length > 0 && (
        <label className="field">
          {tr('Площадка')}
          <select value={other ? OTHER : location} onChange={e => { const v = e.target.value; setOther(v === OTHER); setLocation(v === OTHER ? '' : v); }}>
            <option value="">{tr('Не указана')}</option>
            {options.map(b => <option key={b} value={b}>{b}</option>)}
            <option value={OTHER}>{tr('Другая площадка')}</option>
          </select>
        </label>
      )}
      {other && (
        <label className="field">
          {branches.length > 0 ? tr('Название площадки') : tr('Площадка')}
          <input value={location} maxLength={60} onChange={e => setLocation(e.target.value)} />
        </label>
      )}
      {branches.length === 0 && <p className="muted">{tr('Филиалы для выбора задаются в «Настройки клуба → Паспорт клуба».')}</p>}
      {!!group?.players && location !== init.location && <p className="muted">{tr('После сохранения отчеты и касса филиала считают эту группу по новой площадке.')}</p>}
      <div style={{ marginTop: 12 }}><SwitchRow id={`grp-sub-${id}`} label={tr('Есть абонемент')} checked={sub} disabled={busy} onChange={setSub} /></div>
      <p className="muted" style={{ marginTop: 6 }}>{tr('Выключите, если за эту группу платят по занятиям, а не за месяц.')}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ks-btns">
        <button type="button" className="ks-btn" disabled={busy} onClick={save}>{tr('Сохранить')}</button>
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={onCancel}>{tr('Отмена')}</button>
        {group?.can_delete && <button type="button" className="ks-btn danger" disabled={busy} onClick={() => void remove()}>{tr('Удалить')}</button>}
      </div>
      {dialog}
    </div>
  );
}

// An optional read-only disclosure: the normal group editor performs no extra
// requests. A new check clears the old result and owns a separate lifetime.
function GroupTrialPlan({ scope }: { scope: TrialPlanScope }) {
  const { sortGroups } = useGroupOrder();
  const [result, setResult] = useState<PlannedTrialGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const valid = () => Boolean(scope.id && scope.clubId && scope.current() && !scope.signal.aborted);
  useLayoutEffect(() => {
    const abort = () => {
      request.current?.abort();
      request.current = null;
      setResult(null);
      setError(null);
      setBusy(false);
    };
    abort();
    scope.signal.addEventListener('abort', abort, { once: true });
    return () => {
      scope.signal.removeEventListener('abort', abort);
      request.current?.abort();
      request.current = null;
    };
  }, [scope.signal, scope.id, scope.clubId, scope.current]);
  const check = async () => {
    if (request.current || !valid()) return;
    const controller = new AbortController();
    request.current = controller;
    const active = () => request.current === controller && !controller.signal.aborted && valid();
    setResult(null);
    setError(null);
    setBusy(true);
    try {
      const next = await readPlannedTrials({ ...scope, signal: controller.signal }, active);
      if (active()) setResult(next);
    } catch (e) {
      if (active()) setError(e && typeof e === 'object' && 'code' in e && (e.code === '42501' || e.code === 'KS432')
        ? tr('Нет прав на это действие.') : tr('Не удалось загрузить данные'));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  if (!valid()) return null;
  return <section className="ks-card">
    <h2 className="ks-section-title">{tr('Предстоящие пробные')}</h2>
    <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void check()}>
      {busy ? tr('Загрузка…') : error ? tr('Повторить') : tr('Проверить предстоящие пробные')}
    </button>
    {error && <p role="alert" className="error">{error}</p>}
    {result && <div aria-live="polite">
      <p className="muted">{tr('По состоянию на момент проверки. Это заявки, а не занятые места в группе.')}</p>
      {!result.length ? <p>{tr('Нет предстоящих пробных.')}</p>
        : <ul style={{ paddingInlineStart: 20 }}>{sortGroups(result).map(g => <li key={g.id} style={{ marginBottom: 8, overflowWrap: 'anywhere' }}>
          <b>{g.name}</b> · {g.location?.trim() || tr('Площадка не указана')}<br />
          {tr('Подтвержденные пробные: {n}', { n: g.confirmed })}<br />
          {tr('Приглашения ждут ответа: {n}', { n: g.offered })}
        </li>)}</ul>}
    </div>}
  </section>;
}

export default function ClubGroups({ onChanged, trialScope }: { onChanged?: () => void; trialScope?: TrialPlanScope }) {
  const branches = useBranchNames();
  const { sortGroups } = useGroupOrder();
  const [raw, setRows] = useState<GroupRow[] | null>(null);
  const rows = useMemo(() => (raw ? sortGroups(raw) : null), [raw, sortGroups]);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [edit, setEdit] = useState<string | null>(null); // id группы или 'new'

  useEffect(() => {
    let live = true;
    void call('group_admin_list').then(r => {
      if (!live) return;
      if (r.error || !Array.isArray(r.data)) return setError(errText(r.error ?? 'bad answer'));
      setRows(r.data as GroupRow[]);
    });
    return () => { live = false; };
  }, [reload]);

  if (error) return <Failure title={tr('Не удалось загрузить группы')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!rows) return <Loading title={tr('Группы')} card />;
  const saved = () => { setEdit(null); setReload(n => n + 1); onChanged?.(); };
  const form = (g: GroupRow | null) => <GroupForm key={g?.id ?? 'new'} group={g} branches={branches} onSaved={saved} onCancel={() => setEdit(null)} />;

  return (
    <main className="page">
      <h1>{tr('Группы')}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>{tr('Расписание группы задается в разделе «Расписание», цена — в разделе «Цены».')}</p>
      {edit === 'new' ? form(null) : <button type="button" className="ks-btn" style={{ marginBottom: 12 }} disabled={edit !== null} onClick={() => setEdit('new')}>{tr('Добавить группу')}</button>}
      {edit === null && trialScope?.id && trialScope.clubId && <GroupTrialPlan key={JSON.stringify([trialScope.id, trialScope.clubId, reload])} scope={trialScope} />}
      {rows.length === 0 && edit === null && <EmptyState icon="users" title={tr('Групп пока нет')} text={tr('Добавьте первую группу: после этого можно заводить игроков и расписание.')} />}
      {rows.map(g => edit === g.id ? form(g) : (
        <article className="ks-card" key={g.id}>
          <div className="ks-line pin-end">
            <b style={{ overflowWrap: 'anywhere' }}>{g.name}</b>
            {!groupHasSubscription(g) && <Pill>{tr('без абонемента')}</Pill>}
          </div>
          <div className="ks-muted">{g.location ?? tr('Площадка не указана')} · {tr('игроков: {n}', { n: g.players })}</div>
          <button type="button" className="ks-btn secondary sm" style={{ marginTop: 10 }} disabled={edit !== null} aria-label={tr('Изменить: {x}', { x: g.name })} onClick={() => setEdit(g.id)}>{tr('Изменить')}</button>
        </article>
      ))}
    </main>
  );
}
