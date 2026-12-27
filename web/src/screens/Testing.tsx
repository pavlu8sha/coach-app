import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { tr } from '../i18n';
import { fmtDate, type CoachGroup } from '../lib/coach';
import { decimal, denied, errorText, inputRow, useTestRead, type Catalog, type Definition, type InputRow, type Sheet } from '../lib/testing';
import { dirtyGuard, useDirtyGuard, useNav, useNavState } from '../nav';
import { BackNav } from '../ui/nav';
import { clubDay, clubZone, onClubZone } from '../lib/clubTime';
import { useTodayMutations } from '../lib/todayMutationScope';
import { ConfirmSheet } from '../ui/ConfirmSheet';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { Failure, Loading } from './Message';
import './testing.css';

function useRequest() {
  const lock = useRef(false), live = useRef(false);
  const { mutate, isCurrent } = useTodayMutations();
  async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await mutate(name, args);
    if (error) throw error;
    return data as T;
  }
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  async function run(action: () => Promise<void>) {
    if (lock.current || !isCurrent()) return;
    lock.current = true; setBusy(true); setError('');
    try { await action(); }
    catch (e) { if (live.current) setError(errorText(e)); }
    finally { lock.current = false; if (live.current) setBusy(false); }
  }
  return { busy, error, setError, run, live, rpc };
}

export default function Testing() {
  const nav = useNav();
  const groupList = useTestRead<CoachGroup[]>('testing_groups');
  const [selected, select] = useNavState('testingGroup', '', { entry: 0 });
  const groups = groupList.data;
  const gid = groups?.some(g => g.id === selected) ? selected : groups?.[0]?.id;
  const sheetGroup = groups?.find(g => g.id === nav.top.params.groupId);
  return <main className="page test-work">
    <BackNav managed onBack={() => nav.back()} />
    <h1>{tr('Тестирования')}</h1>
    {groupList.error ? <Failure embedded title={tr('Не удалось загрузить группы')} text={groupList.error} onRetry={groupList.reload} />
      : !groups ? <Loading /> : !gid ? <p className="muted">{tr('Нет групп, в которых вы можете проводить тестирования.')}</p>
      : nav.top.screen === 'testingSheet' ? (sheetGroup ? <><p className="muted">{sheetGroup.name}</p><SheetScreen key={nav.top.params.id} id={nav.top.params.id} /></> : <p role="alert">{tr('Недостаточно прав для этого действия.')}</p>)
      : <>
        <label className="field">{tr('Группа')}<select value={gid} onChange={e => { const next = e.target.value; dirtyGuard.leave(() => select(next)); }}>
          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        <CatalogScreen key={gid} gid={gid} open={id => nav.push('testingSheet', { id, groupId: gid })} />
      </>}
  </main>;
}

function CatalogScreen({ gid, open }: { gid: string; open: (id: string) => void }) {
  const catalog = useTestRead<Catalog>('testing_catalog', { p_group: gid });
  const [picked, pick] = useState('');
  useSyncExternalStore(onClubZone, clubZone, clubZone);
  const today = clubDay();
  const [chosenDate, setDate] = useState<string | null>(null);
  const date = chosenDate ?? today;
  const [filterDay, setFilterDay] = useNavState(`testingDate:${gid}`, '');
  const [creating, setCreating] = useState(false);
  const req = useRequest();
  const current = catalog.data?.definitions.find(d => d.id === picked) ?? catalog.data?.definitions[0];
  if (req.error === tr('Недостаточно прав для этого действия.')) return <Failure embedded title={tr('Ведомость недоступна')} text={req.error} onRetry={() => { req.setError(''); catalog.reload(); }} />;
  if (catalog.error) return <Failure embedded title={tr('Не удалось загрузить тесты')} text={catalog.error} onRetry={catalog.reload} />;
  if (!catalog.data) return <Loading />;
  const { definitions, sheets } = catalog.data;
  const days = [...new Set(sheets.map(s => s.test_date))].sort().reverse();
  const chosen = days.includes(filterDay) ? filterDay : '';
  const openForDate = () => req.run(async () => {
    if (!current || !date || date > today) return;
    const id = await req.rpc<string>('testing_open', { p_group: gid, p_definition: current.id, p_date: date });
    if (!id) throw Error();
    if (req.live.current) open(id);
  });
  return <>
    <section className="card test-panel">
      <h2>{tr('Ведомость тестирования')}</h2>
      {creating ? <CreateDefinition gid={gid} cancel={() => setCreating(false)} saved={id => { pick(id); setCreating(false); catalog.reload(); }} /> : <>
        {!current ? <p className="muted">{tr('Тестов пока нет. Создайте первый тест со своей единицей измерения.')}</p> : <>
          <label className="field">{tr('Тест')}<select aria-label={tr('Тест')} value={current.id} disabled={req.busy} onChange={e => pick(e.target.value)}>
            {definitions.map(d => <option key={d.id} value={d.id}>{definitionLabel(d)}</option>)}
          </select></label>
          {current.protocol && <p className="muted test-protocol">{current.protocol}</p>}
          <label className="field">{tr('Дата тестирования')}<input type="date" value={date} max={today} disabled={req.busy} onChange={e => setDate(e.target.value)} /></label>
          <button className="ks-btn" type="button" disabled={req.busy || !date || date > today} onClick={() => void openForDate()}>{tr('Открыть ведомость')}</button>
        </>}
        <button className="ks-btn secondary" type="button" disabled={req.busy} onClick={() => { req.setError(''); setCreating(true); }}>{tr('Создать тест')}</button>
      </>}
      {req.error && <p className="error" role="alert">{req.error}</p>}
    </section>
    {!creating && <section className="card test-panel"><h2>{tr('Ведомости группы')}</h2>
      {!sheets.length && <p className="muted">{tr('Для этой группы ведомостей пока нет.')}</p>}
      {days.length > 1 && <label className="field">{tr('Фильтр по дате')}
        <select disabled={req.busy} value={chosen} onChange={e => setFilterDay(e.target.value)}>
          <option value="">{tr('Все даты ведомостей')}</option>
          {days.map(day => <option key={day} value={day}>{fmtDate(day)}</option>)}
        </select>
      </label>}
      {sheets.filter(s => !chosen || s.test_date === chosen).map(s => {
        const def = definitions.find(d => d.id === s.definition_id);
        return <button type="button" key={s.id} className="test-linkrow" disabled={req.busy} onClick={() => open(s.id)}>
          <b>{def ? definitionLabel(def) : tr('Тест')}</b><span>{fmtDate(s.test_date)} · {s.published ? tr('Опубликовано') : tr('Черновик')}</span>
        </button>;
      })}
    </section>}
  </>;
}

function definitionLabel(d: Definition) {
  return [d.name, d.unit, d.protocol].filter(Boolean).join(' · ');
}

function CreateDefinition({ gid, saved, cancel }: { gid: string; saved: (id: string) => void; cancel: () => void }) {
  const [name, setName] = useState(''), [unit, setUnit] = useState(''), [protocol, setProtocol] = useState('');
  const req = useRequest();
  useDirtyGuard(!!(name || unit || protocol));
  return <form className="test-panel" onSubmit={e => {
    e.preventDefault();
    void req.run(async () => {
      const id = await req.rpc<string>('testing_create_definition', { p_group: gid, p_name: name.trim(), p_unit: unit.trim(), p_protocol: protocol.trim() || null });
      if (!id) throw Error();
      if (req.live.current) saved(id);
    });
  }}>
    <p className="muted">{tr('Название, единица и методика сохраняются вместе. Для другой методики создайте отдельный тест.')}</p>
    <label className="field">{tr('Название теста')}<input required maxLength={80} value={name} disabled={req.busy} onChange={e => setName(e.target.value)} /></label>
    <label className="field">{tr('Единица измерения')}<input required maxLength={24} value={unit} disabled={req.busy} onChange={e => setUnit(e.target.value)} /></label>
    <ExpandableTextarea label={tr('Методика, условия и попытки (необязательно)')} maxLength={500} value={protocol} readOnly={req.busy} onChange={setProtocol} />
    {req.error && <p className="error" role="alert">{req.error}</p>}
    <button className="ks-btn" type="submit" disabled={req.busy || !name.trim() || !unit.trim()}>{tr('Сохранить тест')}</button>
    <button className="ks-btn secondary" type="button" disabled={req.busy} onClick={() => dirtyGuard.leave(cancel)}>{tr('Отмена')}</button>
  </form>;
}

function SheetScreen({ id }: { id: string }) {
  const sheet = useTestRead<Sheet>('testing_sheet', { p_sheet: id });
  if (sheet.error) return <Failure embedded title={tr('Не удалось загрузить ведомость')} text={sheet.error} onRetry={sheet.reload} />;
  if (!sheet.data) return <Loading />;
  return <Editor key={sheet.data.id} sheet={sheet.data} reload={sheet.reload} />;
}

function Editor({ sheet, reload }: { sheet: Sheet; reload: () => void }) {
  const req = useRequest();
  const [rows, setRows] = useState<Record<string, InputRow>>(() => Object.fromEntries(sheet.rows.map(r => [r.player_id, inputRow(r)])));
  const [revision, setRevision] = useState(sheet.revision), [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false), [confirm, setConfirm] = useState(false);
  const [blocked, setBlocked] = useState(false), [noAccess, setNoAccess] = useState(false);
  const [published, setPublished] = useState(sheet.published);
  useDirtyGuard(dirty && !noAccess);
  function update(id: string, next: Partial<InputRow>) {
    setRows(prev => ({ ...prev, [id]: { ...prev[id], ...next } }));
    setDirty(true); setSaved(false); req.setError('');
  }
  const list = Object.values(rows);
  const skipped = list.filter(r => r.skipped).length;
  const measured = list.filter(r => !r.skipped && r.raw.trim() !== '').length;
  const missing = list.length - measured - skipped;
  const invalid = list.some(r => !r.skipped && decimal(r.raw) === undefined);
  async function write(kind: 'save' | 'publish') {
    await req.run(async () => {
      try {
        if (kind === 'save') {
          const next = await req.rpc<number>('testing_save', { p_sheet: sheet.id, p_revision: revision,
            p_rows: sheet.rows.map(({ player_id }) => {
              const r = rows[player_id];
              return { player_id, value: r.skipped ? null : decimal(r.raw), skipped: r.skipped, reason: r.skipped ? r.reason.trim() || null : null };
            }),
          });
          if (!Number.isInteger(next) || next <= revision) throw Error();
          setRows(Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, r.skipped ? { ...r, raw: '', reason: r.reason.trim() } : { ...r, raw: decimal(r.raw) ?? '', reason: '' }])));
          setRevision(next); setDirty(false); setSaved(true);
        } else {
          await req.rpc('testing_publish', { p_sheet: sheet.id, p_revision: revision });
          setPublished(true); setConfirm(false); setSaved(false);
        }
      } catch (e) {
        // Lost acknowledgement and concurrent edits are indistinguishable. Preserve local input,
        // but never publish an unverified revision or silently overwrite another editor.
        setConfirm(false); setBlocked(kind === 'publish' || errorText(e) === tr('Данные изменились. Загрузите ведомость заново перед продолжением.')); setNoAccess(denied(e)); throw e;
      }
    });
  }
  if (noAccess) return <Failure embedded title={tr('Ведомость недоступна')} text={tr('Недостаточно прав для этого действия.')} onRetry={reload} />;
  return <>
    <header className="card test-panel">
      <span className="muted">{fmtDate(sheet.test_date)} · {published ? tr('Опубликовано') : tr('Черновик')}</span>
      <h2>{sheet.name}</h2><p>{tr('Единица измерения')}: <b>{sheet.unit}</b></p>
      {sheet.protocol && <p className="muted test-protocol">{sheet.protocol}</p>}
      <p className="muted">{published ? tr('Опубликованную ведомость нельзя редактировать.') : tr('Пустое поле означает отсутствие результата. Введите 0 только при нулевом результате.')}</p>
    </header>
    {!sheet.rows.length && <p className="muted">{tr('На эту дату в группе нет доступных игроков.')}</p>}
    <div className="test-roster">
      {sheet.rows.map(row => {
        const r = rows[row.player_id];
        return <section className="card test-row" aria-label={row.full_name} key={row.player_id}>
          <div><b>{row.full_name}</b>
            {row.previous_value != null && row.previous_date && <p className="muted">{tr('Предыдущий результат')}: {row.previous_value} {sheet.unit} · {fmtDate(row.previous_date)}</p>}
          </div>
          {published ? <p>{r.skipped ? [tr('Пропуск теста'), r.reason].filter(Boolean).join(': ') : r.raw ? r.raw + ' ' + sheet.unit : tr('Нет результата')}</p> :
            <fieldset className="test-controls" disabled={req.busy || blocked}>
              <label className="field">{tr('Результат')} ({sheet.unit})<input type="text" inputMode="decimal" autoComplete="off" aria-invalid={!r.skipped && decimal(r.raw) === undefined} value={r.skipped ? '' : r.raw} disabled={r.skipped} onChange={e => update(row.player_id, { raw: e.target.value })} /></label>
              {!r.skipped && decimal(r.raw) === undefined && <p className="error">{tr('Введите неотрицательное число: до 12 цифр до запятой и до 6 после.')}</p>}
              <label className="check"><input type="checkbox" checked={r.skipped} onChange={e => update(row.player_id, { skipped: e.target.checked })} />{tr('Пропуск теста')}</label>
              {r.skipped && <label className="field">{tr('Причина пропуска (необязательно)')}<input value={r.reason} maxLength={200} onChange={e => update(row.player_id, { reason: e.target.value })} /></label>}
            </fieldset>}
        </section>;
      })}
    </div>
    {!published && <section className="card test-panel">
      <h2>{tr('Проверка ведомости')}</h2>
      <p>{tr('Результатов: {n} · Пропусков: {s} · Без записи: {m}', { n: measured, s: skipped, m: missing })}</p>
      {dirty && <p className="muted">{tr('Изменения не сохранены.')}</p>}
      {saved && <p role="status">{tr('Черновик сохранен. Семьи его не видят.')}</p>}
      {req.error && <p role="alert" className="error">{req.error}</p>}
      {blocked ? <button className="ks-btn secondary" type="button" onClick={() => dirtyGuard.leave(reload)}>{tr('Загрузить ведомость заново')}</button> : <>
        <button type="button" className="ks-btn" disabled={!dirty || invalid || req.busy} onClick={() => void write('save')}>{tr('Сохранить черновик')}</button>
        {sheet.can_publish && <button type="button" className="ks-btn secondary" disabled={dirty || req.busy || measured === 0} onClick={() => setConfirm(true)}>{tr('Проверить и опубликовать')}</button>}
      </>}
    </section>}
    {confirm && <ConfirmSheet title={tr('Опубликовать результаты?')} lines={[
      [tr('Тест'), sheet.name], [tr('Дата тестирования'), fmtDate(sheet.test_date)],
      [tr('Результаты'), String(measured)], [tr('Пропуски'), String(skipped)], [tr('Без записи'), String(missing)],
    ]} note={tr('Семья увидит результаты и пропуски своего ребенка. Причины пропусков останутся у сотрудников. После публикации изменить ведомость нельзя.')} confirmLabel={tr('Опубликовать')} busy={req.busy} onCancel={() => setConfirm(false)} onConfirm={() => void write('publish')} />}
  </>;
}
