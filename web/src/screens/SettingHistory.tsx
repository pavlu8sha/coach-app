import { clubCity, intlZone } from '../lib/clubTime';
import { useEffect, useState } from 'react';
import { lang, tr } from '../i18n';
import { CHAMP_FEE_KEY, MATCH_DURATION_KEY, settingDef } from '../lib/clubSettings';
import { BRAND_COLOR_KEY } from '../lib/clubColor';
import { supabase } from '../lib/supabase';

interface Snapshot { key: string; scope: string; value: string | null }
type Action = 'create' | 'change' | 'reset' | 'delete';
interface Change {
  id: number;
  at: string;
  action: Action;
  author: string | null;
  before: Snapshot | null;
  after: Snapshot | null;
}

function titleOf({ key, scope }: Snapshot) {
  if (scope && key === CHAMP_FEE_KEY) return tr('Взнос команды за чемпионат, ₾');
  if (scope && key === MATCH_DURATION_KEY) return tr('Длительность матча команды, мин');
  if (key === 'equipment.required_text') return tr('Требование к форме');
  if (key === 'points_start') return tr('Дата начала начисления баллов');
  if (key === BRAND_COLOR_KEY) return tr('Цвет клуба');
  if (key === 'admin_menu') return tr('Меню администратора');
  if (key === 'parent_debt_enabled') return tr('Показ долга родителям');
  if (key === '__restricted__') return tr('Служебная настройка');
  return settingDef(key)?.title ?? key;
}

const pageSize = 20;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// 0321: unknown settings retain only the fact of mutation. Do not interpret
// absence of scope/value on the restricted snapshot as an ordinary NULL value.
function snapshot(value: unknown): Snapshot | null {
  if (value === null) return null;
  if (!record(value) || typeof value.key !== 'string' || !value.key) throw new Error();
  if (value.key === '__restricted__') {
    if (Object.keys(value).length !== 1) throw new Error();
    return { key: value.key, scope: '', value: null };
  }
  if (Object.keys(value).length !== 3 || typeof value.scope !== 'string' ||
      (value.value !== null && typeof value.value !== 'string')) throw new Error();
  return { key: value.key, scope: value.scope, value: value.value };
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false;
  // Date.parse can normalize an impossible calendar day instead of rejecting it.
  const day = value.slice(0, 10);
  const midnight = new Date(day + 'T00:00:00Z');
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().slice(0, 10) === day;
}

// 0321 returns a descending, exclusive bigint identity cursor; timestamps may
// coincide. Validate the complete page including the lookahead before rendering.
function historyPage(data: unknown, cursor: number | null): Change[] {
  if (!Array.isArray(data) || data.length > pageSize + 1) throw new Error();
  let previous = cursor;
  return data.map((row: unknown) => {
    if (!record(row) || typeof row.id !== 'number' || !Number.isSafeInteger(row.id) || row.id < 1 ||
        (previous !== null && row.id >= previous) || !validTimestamp(row.at) ||
        (row.author !== null && typeof row.author !== 'string')) throw new Error();
    const action = row.action;
    if (action !== 'create' && action !== 'change' && action !== 'reset' && action !== 'delete') throw new Error();
    const before = snapshot(row.before);
    const after = snapshot(row.after);
    if (action === 'create' ? before !== null || after === null
      : action === 'change' ? before === null || after === null || before.key !== after.key || before.scope !== after.scope ||
        // 0321 skips real no-op updates; restricted snapshots conceal the changed values.
        (before.key !== '__restricted__' && before.value === after.value)
      : before === null || after !== null) throw new Error();
    previous = row.id;
    return { id: row.id, at: row.at, action, author: row.author, before, after };
  });
}

const describe = (row: Snapshot | null) => row === null ? tr('Нет записи')
  : row.key === '__restricted__' ? tr('Значение скрыто')
  : row.value === null ? 'NULL' : row.value === '' ? tr('Пустая строка') : row.value;

function HistoryList({ club }: { club: string }) {
  const [rows, setRows] = useState<Change[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(false);
      const result = await supabase.rpc('club_setting_history', { expected_club: club, before_id: cursor, page_size: pageSize + 1 });
      if (!active) return;
      if (result.error) throw new Error();
      const page = historyPage(result.data, cursor);
      setMore(page.length > pageSize);
      setRows(previous => [...(cursor === null ? [] : previous), ...page.slice(0, pageSize)]);
    }
    void load().catch(() => { if (active) { setError(true); setRows([]); setMore(false); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [club, cursor, retry]);

  return <>
    {rows.length > 0 && <p className="muted note">{tr('Время указано по часам клуба: {city}.', { city: clubCity() })}</p>}
    {rows.map(r => {
      const setting = (r.after ?? r.before)!;
      const action = r.action === 'create' ? tr('Создание') : r.action === 'change' ? tr('Изменение')
        : r.action === 'reset' ? tr('Сброс') : tr('Удаление');
      return <article className="ks-card" key={r.id} style={{ overflowWrap: 'anywhere' }}>
        <strong>{titleOf(setting)}{setting.scope && ' · ' + setting.scope}</strong>
        <p className="muted note" style={{ margin: '6px 0' }}>{action} · {new Date(r.at).toLocaleString(lang(), { timeZone: intlZone() })}</p>
        <div style={{ whiteSpace: 'pre-wrap', marginBottom: 6 }}>{describe(r.before)} → <b>{describe(r.after)}</b></div>
        <small>{r.author || tr('Автор не отображается')}</small>
      </article>;
    })}
    {loading ? <p role="status">{tr('Загрузка…')}</p> : error ? <>
      <p role="alert">{tr('Не удалось загрузить историю настроек.')}</p>
      <button type="button" className="ks-btn secondary" onClick={() => { setCursor(null); setRetry(n => n + 1); }}>{tr('Повторить')}</button>
    </> : more ? <button type="button" className="ks-btn secondary" onClick={() => setCursor(rows[rows.length - 1].id)}>{tr('Показать еще')}</button>
      : rows.length === 0 && <p>{tr('Изменений пока нет.')}</p>}
  </>;
}

export function SettingHistory({ club, version }: { club: string; version: number }) {
  const [open, setOpen] = useState(false);
  return <section>
    <button className="ks-btn secondary" type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}>
      {tr('История изменений настроек')}
    </button>
    {open && <HistoryList key={`${club}:${version}`} club={club} />}
  </section>;
}
