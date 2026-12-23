import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { errMsg } from '../lib/coach';
import { hasQuarterData, quarterAlt, quarterFacts, noteAuthor, renderQuarterPng, type QuarterSummary } from '../lib/quarterCard';
import { FIRST_QUARTER, endedQuarters, quarterLabel, quarterShort, todayTbilisi } from '../lib/quarter';
import { supabase } from '../lib/supabase';
import { EmptyState, Segmented, SkeletonRows } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useClubColor } from '../ui/telegram-theme';
import { useCardBrand } from '../lib/cardBrand';

// Итоги ребенка за 3 месяца для родителя (0397). Условия: docs/CHILD_QUARTER_ACCEPTANCE.md.
// Данные хранятся только в состоянии экрана: общего кэша, который пережил бы выход, нет.

export async function loadChildQuarter(playerId: string, quarter: string): Promise<{ data: QuarterSummary | null; error: string | null }> {
  try {
    const { data, error } = await supabase.rpc('child_quarter_summary', { p_player: playerId, p_quarter: `${quarter}-01` });
    if (error) return { data: null, error: error.code === 'PGRST202' ? tr('итоги за 3 месяца еще не установлены в базе (миграция 0397)') : errMsg(error) };
    const row = Array.isArray(data) ? (data[0] as QuarterSummary | undefined) : undefined;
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
function QuarterPicture({ s, quarter, onBack }: { s: QuarterSummary; quarter: string; onBack: () => void }) {
  const [pic, setPic] = useState<{ url: string; blob: Blob } | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const color = useClubColor();
  const brand = useCardBrand();
  useEffect(() => {
    if (!brand) return; // паспорт клуба еще грузится
    let live = true;
    let url: string | null = null;
    renderQuarterPng(s, quarter, color, brand).then(
      blob => { if (!live) return; url = URL.createObjectURL(blob); setPic({ url, blob }); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [s, quarter, tries, color, brand]);
  const share = async () => {
    if (!pic) return;
    try {
      await navigator.share({ files: [new File([pic.blob], `${brand?.own ? 'kickstart' : 'itogi'}-${quarter}.png`, { type: 'image/png' })] });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setFailed(true);
    }
  };
  const canShare = canShareFiles();
  return (
    <main className="page">
      <div style={{ marginBottom: 8 }}><BackNav onBack={onBack} /></div>
      {pic ? <img className="ks-quarter-pic" src={pic.url} alt={quarterAlt(s, quarter)} /> : !failed && <div className="ks-quarter-pic ks-pcard-wait" role="status">{tr('Готовлю картинку…')}</div>}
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

export default function ChildQuarter({ playerId, onBack }: { playerId: string; onBack: () => void }) {
  const [list] = useState(() => endedQuarters(todayTbilisi()));
  const [quarter, setQuarter] = useState(list[0] ?? FIRST_QUARTER);
  const [reload, setReload] = useState(0);
  const [picture, setPicture] = useState(false);
  const [result, setResult] = useState<{ quarter: string; data: QuarterSummary | null; error: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    setResult(null);
    void loadChildQuarter(playerId, quarter).then(r => { if (live) setResult({ quarter, ...r }); });
    return () => { live = false; };
  }, [playerId, quarter, reload]);
  const own = result?.quarter === quarter ? result : null; // ответ для прежнего периода не показываем
  const s = own?.data ?? null;

  if (picture && s) return <QuarterPicture s={s} quarter={quarter} onBack={() => setPicture(false)} />;
  return (
    <main className="page">
      <div style={{ marginBottom: 8 }}><BackNav onBack={onBack} managed /></div>
      <h1>{tr('Итоги за 3 месяца')}</h1>
      {list.length > 1 && <Segmented mode="filter" label={tr('Период')} value={quarter} onChange={setQuarter} items={list.map(q => ({ value: q, label: quarterShort(q) }))} />}
      {!own ? <section className="ks-card" role="status" aria-label={tr('Загрузка')}><SkeletonRows count={3} avatar={false} /></section>
        : own.error ? (
          <section className="ks-card" role="alert">
            <b>{tr('Не удалось загрузить итоги')}</b>
            <p className="muted">{own.error}</p>
            <button type="button" className="ks-btn secondary" onClick={() => setReload(n => n + 1)}>{tr('Повторить')}</button>
          </section>
        ) : !hasQuarterData(s) ? <EmptyState icon="calendar" title={tr('За эти 3 месяца отметок нет')} text={tr('Здесь появятся тренировки и матчи, на которых был ребенок.')} />
        : (
          <>
            <section className="ks-card" aria-label={tr('Итоги за 3 месяца')}>
              <h2 className="ks-h" style={{ marginBottom: 2, overflowWrap: 'anywhere' }}>{s.first_name}</h2>
              <div className="ks-muted">{[quarterLabel(quarter), s.group_name].filter(Boolean).join(' · ')}</div>
              {quarterFacts(s).length > 0 && <div className="ks-quarter-facts">{quarterFacts(s).map(f => <div key={f.label}><b>{f.value}</b><span>{f.label}</span></div>)}</div>}
              {s.note && <blockquote className="ks-quarter-note"><p>{s.note}</p><footer>{noteAuthor(s)}</footer></blockquote>}
            </section>
            <button type="button" className="ks-btn" onClick={() => setPicture(true)}>{tr('Картинка для семьи')}</button>
          </>
        )}
    </main>
  );
}
