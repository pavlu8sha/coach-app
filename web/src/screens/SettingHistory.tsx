import { clubCity, intlZone } from '../lib/clubTime';
import { useEffect, useState } from 'react';
import { lang, tr } from '../i18n';
import { CHAMP_FEE_KEY, MATCH_DURATION_KEY, settingDef } from '../lib/clubSettings';
import { BRAND_COLOR_KEY } from '../lib/clubColor';
import { supabase } from '../lib/supabase';

interface Snapshot { key: string; scope: string; value: string | null }
interface Change {
  id: number;
  at: string;
  action: string;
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
      if (result.error || !Array.isArray(result.data)) throw new Error();
      const page = result.data as unknown as Change[];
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
    {open && <HistoryList key={club + version} club={club} />}
  </section>;
}
