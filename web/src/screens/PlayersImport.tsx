import { useEffect, useMemo, useState } from 'react';
import { tr } from '../i18n';
import { fmtDate } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { clearOwnerRequestKey, ownerRequestKey } from '../lib/ownerRequestKey';
import { statusLabel, type PlayerStatus } from '../lib/playerStatus';
import {
  buildRows, detect, fieldLabels, groupKey, ImportFileError, MAX_ROWS, parseFile, parseText, SAMPLE, unknownGroups,
  type BuiltRow, type Detected, type Field, type ImportTable,
} from '../lib/playersImport';
import { supabase } from '../lib/supabase';
import { genericKnown, userError } from '../lib/userError';
import { useConfirm } from '../ui/ConfirmSheet';
import { ListRow } from '../ui/components';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { BackNav } from '../ui/nav';

// «Загрузить из таблицы» (0426). Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, З1–З14.
// Просмотр и запись проверяет одна функция базы; экран показывает ее ответ и ничего не решает сам.
interface Same { name: string; birth: string | null; status?: PlayerStatus; group: string | null; row?: number }
interface Checked { n: number; state: 'add' | 'skip' | 'error'; problems: string[]; same: Same | null }
interface Answer { ok: boolean; repeated: boolean; id: string | null; add: number; skip: number; error: number; rows: Checked[] }
interface Batch { id: string; created_at: string; added: number; remaining: number; undone_at: string | null }
interface GroupRef { id: string; name: string }
type Step = 'source' | 'columns' | 'preview' | 'done';

const KEY = 'players_import';
const NONE = '\u0000none'; // «Без группы»: такого id не бывает

const errText = (e: unknown) => userError(e, m =>
  m.includes('request reused') ? tr('Список изменился. Проверьте его и загрузите еще раз.')
  : m.includes('import undone') ? tr('Эта загрузка уже отменена. Начните новую.')
  : m.includes('import not found') ? tr('Загрузка не найдена. Обновите экран.')
  : m.includes('too many rows') ? tr('За один раз можно загрузить не больше {n} строк.', { n: MAX_ROWS })
  : genericKnown(m));
const fileText = (e: unknown) => {
  const code = e instanceof ImportFileError ? e.code : 'broken';
  return code === 'old' ? tr('Старый формат .xls или файл с паролем. Сохраните таблицу как .xlsx без пароля.')
    : code === 'big' ? tr('Файл слишком большой: можно до 5 МБ.')
    : code === 'format' ? tr('Подходят файлы .xlsx и .csv.')
    : tr('Не удалось прочитать файл. Сохраните таблицу заново как .xlsx или скопируйте строки сюда.');
};
const call = async (fn: string, args?: Record<string, unknown>) => {
  try {
    return await supabase.rpc(fn, args);
  } catch (error) {
    return { data: null, error };
  }
};

function problemText(code: string, b: BuiltRow): string {
  if (code === 'name') return tr('нет имени или оно слишком короткое или длинное');
  if (code === 'birth') return b.bad.includes('birth_ambiguous') ? tr('дата рождения: непонятно, где день, а где месяц. Напишите ДД.ММ.ГГГГ') : tr('дата рождения: нужна существующая дата, например 04.03.2018');
  if (code === 'joined') return b.bad.includes('joined_ambiguous') ? tr('дата вступления: непонятно, где день, а где месяц. Напишите ДД.ММ.ГГГГ') : tr('дата вступления: не раньше 2020 года и не позже чем через год');
  if (code === 'number') return tr('номер: целое число от 1 до 99');
  if (code === 'number_group') return tr('номер: у игрока нет командной группы');
  if (code === 'position') return tr('позиция длиннее 40 знаков');
  if (code === 'sex') return tr('пол: напишите «м» или «ж»');
  if (code === 'group') return tr('группа не найдена в клубе');
  return tr('строка не прошла проверку');
}

const sameText = (s: Same) => {
  const birth = s.birth ? fmtDate(s.birth) : tr('дата рождения не указана');
  return s.row !== undefined
    ? tr('Такое же имя в строке {n} ({x}).', { n: s.row, x: birth })
    : tr('Такое имя уже есть: {x}.', { x: [s.name, birth, s.group ?? tr('без группы'), s.status ? statusLabel(s.status).toLowerCase() : null].filter(Boolean).join(', ') });
};
const yearAgo = () => {
  const day = tbilisiToday();
  return String(Number(day.slice(0, 4)) - 1) + (day.endsWith('-02-29') ? '-02-28' : day.slice(4));
};

function Batches({ version, onUndone }: { version: number; onUndone: () => void }) {
  const { ask, dialog } = useConfirm();
  const [rows, setRows] = useState<Batch[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    void call('players_import_list').then(r => {
      if (!live) return;
      if (r.error || !Array.isArray(r.data)) return setMsg(errText(r.error ?? 'bad answer'));
      setRows(r.data as Batch[]);
    });
    return () => { live = false; };
  }, [version, reload]);
  const undo = async (b: Batch) => {
    if (!(await ask({
      title: tr('Отменить загрузку?'), lines: [[tr('Будет удалено игроков'), String(b.remaining)]],
      note: tr('Удалить можно, только пока у этих игроков нет отметок, оплат, абонементов, матчей и привязанных родителей.'),
      confirmLabel: tr('Удалить игроков'), danger: true,
    }))) return;
    setBusy(true);
    setMsg(null);
    const r = await call('players_import_undo', { p_import: b.id });
    setBusy(false);
    if (r.error) return setMsg(errText(r.error));
    const a = r.data as { ok: boolean; used: number; deleted: number };
    if (!a.ok) return setMsg(tr('Отменить нельзя: игроков, у которых уже есть записи: {n}. Никто не удален.', { n: a.used }));
    setMsg(tr('Загрузка отменена. Удалено игроков: {n}.', { n: a.deleted }));
    setReload(n => n + 1);
    onUndone();
  };
  if (!rows?.length && !msg) return null;
  return (
    <section aria-label={tr('Последние загрузки')}>
      <h2 className="ks-section-title">{tr('Последние загрузки')}</h2>
      {msg && <p role="status">{msg}</p>}
      {rows?.map(b => (
        <article className="ks-card" key={b.id}>
          <b>{fmtDate(b.created_at.slice(0, 10))} · {tr('добавлено: {n}', { n: b.added })}</b>
          {b.undone_at ? <p className="muted">{tr('Отменена')}</p>
            : b.remaining > 0 && <button type="button" className="ks-btn secondary sm" style={{ marginTop: 10 }} disabled={busy} onClick={() => void undo(b)}>{tr('Отменить загрузку')}</button>}
        </article>
      ))}
      {dialog}
    </section>
  );
}

export default function PlayersImport({ groups, onBack, onChanged, onDone }: { groups: GroupRef[]; onBack: () => void; /** Состав изменился: список игроков пора перечитать. */ onChanged: () => void; onDone: () => void }) {
  const { ask, dialog } = useConfirm();
  const [step, setStep] = useState<Step>('source');
  const [text, setText] = useState('');
  const [found, setFound] = useState<Detected | null>(null);
  const [fields, setFields] = useState<(Field | null)[]>([]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  const [forced, setForced] = useState<ReadonlySet<number>>(new Set());
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [version, setVersion] = useState(0);

  const labels = fieldLabels();
  const built = useMemo(() => (found ? buildRows(found.rows, fields, groups, Object.fromEntries(Object.entries(choice).map(([k, v]) => [k, v === NONE ? '' : v])), found.titles) : []), [found, fields, groups, choice]);
  const strange = useMemo(() => (found ? unknownGroups(found.rows, fields, groups) : []), [found, fields, groups]);
  const byRow = useMemo(() => new Map(built.map(b => [b.n, b])), [built]);

  const open = (table: ImportTable) => {
    if (table.length === 0) return setError(tr('В таблице нет строк.'));
    const d = detect(table);
    if (d.rows.length === 0) return setError(tr('Под заголовками нет ни одной строки.'));
    setFound(d);
    setFields(d.fields);
    setChoice({});
    setSkipped(new Set());
    setForced(new Set());
    setAnswer(null);
    setError(null);
    setStep('columns');
  };
  const pick = async (input: HTMLInputElement) => {
    const f = input.files?.[0];
    if (!f) return;
    setBusy(true);
    setError(null);
    try {
      open(await parseFile(f));
    } catch (e) {
      setError(fileText(e));
    }
    input.value = ''; // тот же файл после исправления выбирается снова
    setBusy(false);
  };
  const copySample = () => {
    void navigator.clipboard?.writeText(SAMPLE()).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }, () => setError(tr('Не удалось скопировать образец.')));
  };

  const rowsFor = (skip: ReadonlySet<number>, force: ReadonlySet<number>) => built.filter(b => !skip.has(b.n)).map(b => (force.has(b.n) ? { ...b.row, force: true } : b.row));
  const check = async (skip = skipped, force = forced) => {
    const rows = rowsFor(skip, force);
    if (rows.length === 0) return setError(tr('Не осталось ни одной строки.'));
    if (rows.length > MAX_ROWS) return setError(tr('Строк: {x}. За один раз можно загрузить не больше {n}.', { x: rows.length, n: MAX_ROWS }));
    setBusy(true);
    setError(null);
    const r = await call('players_import', { p_request: ownerRequestKey(KEY, rows), p_rows: rows, p_commit: false });
    setBusy(false);
    if (r.error) return setError(errText(r.error));
    setSkipped(skip);
    setForced(force);
    setAnswer(r.data as Answer);
    setStep('preview');
  };
  const toPreview = () => {
    if (!fields.some(f => f === 'name' || f === 'last' || f === 'first')) return setError(tr('Укажите, в какой колонке имя игрока.'));
    if (strange.some(g => !choice[groupKey(g)])) return setError(tr('Выберите группу для каждого незнакомого названия.'));
    void check();
  };
  const commit = async () => {
    const rows = rowsFor(skipped, forced);
    const adding = new Set(answer?.rows.filter(r => r.state === 'add').map(r => r.n));
    const cutoff = yearAgo();
    const old = built.filter(b => adding.has(b.n) && b.row.joined && b.row.joined < cutoff);
    if (old.length > 0 && !(await ask({
      title: tr('Проверьте даты вступления'),
      lines: [[tr('Старше года'), String(old.length)], [tr('Самая ранняя'), fmtDate(old.map(b => b.row.joined as string).sort()[0])]],
      note: tr('С этой даты игрок может появиться в списках посещаемости за прошлые занятия.'),
      cancelLabel: tr('Исправить дату'), confirmLabel: tr('Все верно'),
    }))) return;
    setBusy(true);
    setError(null);
    const r = await call('players_import', { p_request: ownerRequestKey(KEY, rows), p_rows: rows, p_commit: true });
    setBusy(false);
    if (r.error) {
      // после сбоя связи ключ остается: повтор не создаст игроков второй раз; отмененной загрузке нужен новый ключ
      if ((r.error as { message: string }).message.includes('import undone')) clearOwnerRequestKey(KEY);
      return setError(errText(r.error));
    }
    const a = r.data as Answer;
    setAnswer(a);
    if (!a.ok) return setError(tr('Пока вы смотрели, данные клуба изменились. Проверьте строки еще раз.'));
    clearOwnerRequestKey(KEY);
    setVersion(n => n + 1);
    setStep('done');
    onChanged();
  };

  const with1 = (s: ReadonlySet<number>, n: number) => new Set([...s, n]);
  const errors = answer?.rows.filter(r => r.state === 'error') ?? [];
  const adds = answer?.rows.filter(r => r.state === 'add') ?? [];
  const skips = answer?.rows.filter(r => r.state === 'skip') ?? [];
  const years = adds.filter(r => byRow.get(r.n)?.warn.includes('year'));
  const back = step === 'preview' ? () => { setError(null); setStep('columns'); } : step === 'columns' ? () => { setError(null); setStep('source'); } : null;
  const line = (r: Checked) => tr('Строка {n}', { n: r.n }) + ': ' + (byRow.get(r.n)?.label || tr('без имени'));

  return (
    <main className="page">
      {/* Один обработчик на промежуточные шаги; BackNav обновляет callback через ref.
          Перерегистрация между шагами запускает лишний асинхронный откат history. */}
      {back ? <BackNav key="step" onBack={back} /> : <BackNav key="root" managed onBack={step === 'done' ? onDone : onBack} />}
      <h1>{tr('Загрузить из таблицы')}</h1>

      {step === 'source' && <>
        <p className="muted">{tr('Обязательно только имя. Можно добавить дату рождения, группу, дату вступления, номер, позицию и пол. Уже заведенные игроки не изменятся.')}</p>
        <label className="field">{tr('Файл .xlsx или .csv')}
          <input type="file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={e => void pick(e.currentTarget)} />
        </label>
        <ExpandableTextarea label={tr('Или вставьте строки из Excel или Google Таблиц')} rows={6} value={text} onChange={setText} />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="ks-btns">
          <button type="button" className="ks-btn" disabled={busy || !text.trim()} onClick={() => open(parseText(text))}>{tr('Продолжить')}</button>
          <button type="button" className="ks-btn secondary" onClick={copySample}>{copied ? tr('Скопировано') : tr('Скопировать образец')}</button>
        </div>
        <p className="muted" style={{ marginTop: 10 }}>{tr('Образец вставьте в пустую таблицу и заполните. Имена и телефоны родителей не загружаются: родитель входит сам и дает согласие.')}</p>
        <Batches version={version} onUndone={onChanged} />
      </>}

      {step === 'columns' && found && <>
        <p className="muted" style={{ marginBottom: 8 }}>{tr('Проверьте, что где записано. Строк: {n}.', { n: built.length })}</p>
        {found.parents.length > 0 && <p className="ks-card" role="note">{tr('Контакты родителей не загружаются: {x}. Родитель входит сам и дает согласие.', { x: found.parents.join(', ') })}</p>}
        {found.unknown.length > 0 && <p className="muted">{tr('Незнакомые колонки: {x}. Они не загрузятся, если не выбрать для них поле.', { x: found.unknown.join(', ') })}</p>}
        {found.titles.map((t, i) => (
          <label className="field" key={i}>
            {found.header ? t || tr('Колонка {n}', { n: i + 1 }) : tr('Колонка {n}: {x}', { n: i + 1, x: t || '…' })}
            <select value={fields[i] ?? ''} onChange={e => {
              const v = (e.target.value || null) as Field | null;
              setFields(cur => cur.map((f, j) => (j === i ? v : f === v ? null : f)));
            }}>
              <option value="">{tr('Не загружать')}</option>
              {(Object.keys(labels) as Field[]).map(f => <option key={f} value={f}>{labels[f]}</option>)}
            </select>
          </label>
        ))}
        {strange.length > 0 && <>
          <h2 className="ks-section-title">{tr('Этих групп нет в клубе')}</h2>
          <p className="muted">{tr('Выберите группу или «Без группы». Новую группу можно создать в «Настройки → Группы».')}</p>
          {strange.map(g => (
            <label className="field" key={groupKey(g)}>
              {g}
              <select value={choice[groupKey(g)] ?? ''} onChange={e => { const v = e.target.value; setChoice(c => ({ ...c, [groupKey(g)]: v })); }}>
                <option value="">{tr('Выберите')}</option>
                <option value={NONE}>{tr('Без группы')}</option>
                {groups.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          ))}
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="ks-btn" disabled={busy} onClick={toPreview}>{busy ? tr('Проверяем…') : tr('Проверить список')}</button>
      </>}

      {step === 'preview' && answer && <>
        <div className="ks-card" role="status">
          <b>{tr('Будет добавлено: {n}', { n: answer.add })}</b>
          <div className="ks-muted">{tr('Уже есть, пропустим: {n}', { n: answer.skip })}</div>
          <div className="ks-muted">{tr('Нужно решить: {n}', { n: answer.error })}</div>
          {skipped.size > 0 && <div className="ks-muted">{tr('Исключено вами: {n}', { n: skipped.size })}</div>}
        </div>
        {errors.length > 0 && <>
          <h2 className="ks-section-title">{tr('Нужно решить')}</h2>
          <p className="muted">{tr('Исправьте строки в таблице и загрузите ее снова или исключите их.')}</p>
          {errors.map(r => {
            const b = byRow.get(r.n);
            const other = r.problems.filter(p => p !== 'same_name');
            return (
              <article className="ks-card" key={r.n}>
                <b style={{ overflowWrap: 'anywhere' }}>{line(r)}</b>
                {b && other.map(p => <p className="error" key={p}>{problemText(p, b)}</p>)}
                {r.problems.includes('same_name') && r.same && <p>{sameText(r.same)}</p>}
                <div className="ks-btns">
                  {other.length === 0 && r.same && <button type="button" className="ks-btn secondary sm" disabled={busy} aria-label={tr('Это другой игрок, строка {n}', { n: r.n })} onClick={() => void check(skipped, with1(forced, r.n))}>{tr('Это другой игрок')}</button>}
                  <button type="button" className="ks-btn secondary sm" disabled={busy} aria-label={tr('Исключить строку {n}', { n: r.n })} onClick={() => void check(with1(skipped, r.n), forced)}>{tr('Исключить')}</button>
                </div>
              </article>
            );
          })}
          {errors.length > 1 && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void check(new Set([...skipped, ...errors.map(r => r.n)]), forced)}>{tr('Исключить все эти строки ({n})', { n: errors.length })}</button>}
        </>}
        {years.length > 0 && <p className="ks-card" role="note">{tr('Указан только год рождения, дата останется пустой. Строки: {x}.', { x: years.map(r => r.n).join(', ') })}</p>}
        {adds.length > 0 && (
          <details className="ks-group">
            <summary><div className="ks-line"><b>{tr('Кого добавим')}</b><span className="muted">{adds.length}</span></div></summary>
            {adds.map(r => { const b = byRow.get(r.n); return (
              <ListRow key={r.n} title={b?.label ?? ''} sub={[[b?.row.birth ? fmtDate(b.row.birth) : null, groups.find(g => g.id === b?.row.group)?.name ?? tr('без группы'), b?.row.number ? '№ ' + b.row.number : null].filter(Boolean).join(' · ')]} />
            ); })}
          </details>
        )}
        {skips.length > 0 && (
          <details className="ks-group">
            <summary><div className="ks-line"><b>{tr('Уже есть, пропустим')}</b><span className="muted">{skips.length}</span></div></summary>
            {skips.map(r => <ListRow key={r.n} title={line(r)} />)}
          </details>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="ks-btn" disabled={busy || answer.error > 0 || answer.add === 0} onClick={() => void commit()}>{busy ? tr('Подождите…') : tr('Добавить игроков: {n}', { n: answer.add })}</button>
      </>}

      {step === 'done' && answer && <>
        <div className="ks-card" role="status">
          <b>{tr('Добавлено игроков: {n}', { n: answer.add })}</b>
          {answer.skip > 0 && <div className="ks-muted">{tr('Пропущено, уже были: {n}', { n: answer.skip })}</div>}
        </div>
        <p style={{ marginBottom: 12 }}>{tr('Если у группы есть цена и абонемент, игроки уже видны в разделе «Оплаты → Должники». Проверьте цены и список.')}</p>
        <button type="button" className="ks-btn" onClick={onDone}>{tr('К списку игроков')}</button>
        <Batches version={version} onUndone={onChanged} />
      </>}
      {dialog}
    </main>
  );
}
