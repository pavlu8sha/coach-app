import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { errMsg } from '../lib/coach';
import { hasMonthData, monthAlt, monthFacts, noteAuthor, renderMonthPng, type MonthSummary } from '../lib/monthCard';
import { monthLabel, shiftMonth } from '../lib/pointsLedger';
import { supabase } from '../lib/supabase';
import { EmptyState, Segmented, SkeletonRows } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useClubColor } from '../ui/telegram-theme';
import { useCardBrand } from '../lib/cardBrand';

// «Месяц ребенка» для родителя (0392). Условия: docs/CHILD_MONTH_ACCEPTANCE.md.
// Данные хранятся только в состоянии экрана: общего кэша, который пережил бы выход, нет.

const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).slice(0, 7);
/** Последний закончившийся месяц по Тбилиси (YYYY-MM). */
export const lastFullMonth = () => shiftMonth(thisMonth(), -1);

export async function loadChildMonth(playerId: string, month: string): Promise<{ data: MonthSummary | null; error: string | null }> {
  try {
    const { data, error } = await supabase.rpc('child_month_summary', { p_player: playerId, p_month: `${month}-01` });
    if (error) return { data: null, error: error.code === 'PGRST202' ? tr('итоги месяца еще не установлены в базе (миграция 0392)') : errMsg(error) };
    const row = Array.isArray(data) ? (data[0] as MonthSummary | undefined) : undefined;
    return row ? { data: row, error: null } : { data: null, error: tr('Нет данных') };
  } catch {
    return { data: null, error: tr('Не удалось загрузить') };
  }
}

const canShareFiles = () => {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([], 'a.png', { type: 'image/png' })] });
  } catch {
    return false;
  }
};

/** Картинка внутри приложения: окно Telegram на файл не уводим (урок 2026-12-11). */
function MonthPicture({ s, month, onBack }: { s: MonthSummary; month: string; onBack: () => void }) {
  const [pic, setPic] = useState<{ url: string; blob: Blob } | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const color = useClubColor();
  const brand = useCardBrand();
  useEffect(() => {
    if (!brand) return; // паспорт клуба еще грузится
    let live = true;
    let url: string | null = null;
    renderMonthPng(s, month, color, brand).then(
      blob => { if (!live) return; url = URL.createObjectURL(blob); setPic({ url, blob }); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [s, month, tries, color, brand]);
  const share = async () => {
    if (!pic) return;
    try {
      await navigator.share({ files: [new File([pic.blob], `${brand?.own ? 'kickstart' : 'itogi'}-${month}.png`, { type: 'image/png' })] });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setFailed(true);
    }
  };
  const canShare = canShareFiles();
  return (
    <main className="page">
      <div style={{ marginBottom: 8 }}><BackNav onBack={onBack} /></div>
      {pic ? <img className="ks-month-pic" src={pic.url} alt={monthAlt(s, month)} /> : !failed && <div className="ks-month-pic ks-pcard-wait" role="status">{tr('Готовлю картинку…')}</div>}
      {failed && (
        <div role="alert">
          <p className="error">{pic ? tr('Не удалось поделиться. Нажмите на картинку и удерживайте ее.') : tr('Не удалось создать картинку. Попробуйте еще раз.')}</p>
          {!pic && <button type="button" className="ks-btn secondary" onClick={() => { setFailed(false); setTries(n => n + 1); }}>{tr('Повторить')}</button>}
        </div>
      )}
      {pic && canShare && <button type="button" className="ks-btn" onClick={() => void share()}>{tr('Поделиться')}</button>}
      {pic && !canShare && <p className="muted">{tr('Нажмите на картинку и удерживайте ее, затем выберите «Сохранить в Фото».')}</p>}
    </main>
  );
}

export default function ChildMonth({ playerId, onBack }: { playerId: string; onBack: () => void }) {
  const last = useRef(lastFullMonth()).current;
  const [month, setMonth] = useState(last);
  const [reload, setReload] = useState(0);
  const [picture, setPicture] = useState(false);
  const [result, setResult] = useState<{ month: string; data: MonthSummary | null; error: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    setResult(null);
    void loadChildMonth(playerId, month).then(r => { if (live) setResult({ month, ...r }); });
    return () => { live = false; };
  }, [playerId, month, reload]);
  const own = result?.month === month ? result : null; // ответ для прежнего месяца не показываем
  const s = own?.data ?? null;

  if (picture && s) return <MonthPicture s={s} month={month} onBack={() => setPicture(false)} />;
  return (
    <main className="page">
      <div style={{ marginBottom: 8 }}><BackNav onBack={onBack} managed /></div>
      <h1>{tr('Итоги месяца')}</h1>
      <Segmented mode="filter" label={tr('Месяц')} value={month} onChange={setMonth} items={[last, shiftMonth(last, -1), shiftMonth(last, -2)].map(m => ({ value: m, label: monthLabel(m).split(' ')[0] }))} />
      {!own ? <section className="ks-card" role="status" aria-label={tr('Загрузка')}><SkeletonRows count={3} avatar={false} /></section>
        : own.error ? (
          <section className="ks-card" role="alert">
            <b>{tr('Не удалось загрузить итоги')}</b>
            <p className="muted">{own.error}</p>
            <button type="button" className="ks-btn secondary" onClick={() => setReload(n => n + 1)}>{tr('Повторить')}</button>
          </section>
        ) : !hasMonthData(s) ? <EmptyState icon="calendar" title={tr('За этот месяц отметок нет')} text={tr('Здесь появятся тренировки и матчи, на которых был ребенок.')} />
        : (
          <>
            <section className="ks-card" aria-label={tr('Итоги месяца')}>
              <h2 className="ks-h" style={{ marginBottom: 2, overflowWrap: 'anywhere' }}>{s.first_name}</h2>
              <div className="ks-muted">{[monthLabel(month), s.group_name].filter(Boolean).join(' · ')}</div>
              {monthFacts(s).length > 0 && <div className="ks-month-facts">{monthFacts(s).map(f => <div key={f.label}><b>{f.value}</b><span>{f.label}</span></div>)}</div>}
              {s.note && <blockquote className="ks-month-note"><p>{s.note}</p><footer>{noteAuthor(s)}</footer></blockquote>}
            </section>
            <button type="button" className="ks-btn" onClick={() => setPicture(true)}>{tr('Картинка для семьи')}</button>
          </>
        )}
    </main>
  );
}
