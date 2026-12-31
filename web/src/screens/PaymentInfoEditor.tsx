import { useState } from 'react';
import { useDirtyGuard } from '../nav';
import { useClubContent, useClubProfile } from '../lib/clubProfile';
import { BLANK_PAYMENT_INFO, FALLBACK_PAYMENT_INFO, updatedLabel, usePaymentInfo, type PaymentInfoData } from '../lib/paymentInfo';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { supabase } from '../lib/supabase';
import { PaymentInfoNotice } from './PaymentInfo';
import { tr } from '../i18n';

const errText = (m: string) =>
  m.includes('forbidden') ? tr('Нет прав: реквизиты и правила правит только администратор.')
  : m.includes('bad details') ? tr('Проверьте реквизиты: все четыре значения должны быть заполнены.')
  : m.includes('bad rules') ? tr('Проверьте правила: у каждого раздела нужны заголовок и хотя бы один пункт.')
  : m.includes('Could not find the function') || m.includes('payment_info') ? tr('Раздел еще не установлен в базе (миграция 0099).')
  : tr('Не удалось сохранить.');

const toLines = (items: string[]) => items.join('\n');
const fromLines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean);

// own: у Kickstart есть утвержденные значения и постоянный состав правил; другой клуб заполняет свои и сам добавляет разделы (#1236 Т1)
function Form({ initial, own, onSaved }: { initial: PaymentInfoData; own: boolean; onSaved?: () => void }) {
  const [values, setValues] = useState(initial.details.map(d => d.value));
  const [titles, setTitles] = useState(initial.rules.map(r => r.title));
  const [texts, setTexts] = useState(initial.rules.map(r => toLines(r.items)));
  const [saved, setSaved] = useState(() => JSON.stringify([initial.details.map(d => d.value), initial.rules.map(r => r.title), initial.rules.map(r => toLines(r.items))]));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const reset = () => {
    setValues(FALLBACK_PAYMENT_INFO.details.map(d => d.value));
    setTitles(FALLBACK_PAYMENT_INFO.rules.map(r => r.title));
    setTexts(FALLBACK_PAYMENT_INFO.rules.map(r => toLines(r.items)));
    setMsg({ ok: true, text: tr('Подставлены утвержденные значения. Нажмите «Сохранить», чтобы применить.') });
  };
  const rules = titles.map((title, i) => ({ title: title.trim(), items: fromLines(texts[i]) }));
  useDirtyGuard(JSON.stringify([values, titles, texts]) !== saved);
  const invalid = values.some(v => !v.trim()) || rules.some(r => !r.title || r.items.length === 0);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('payment_info_save', { d: initial.details.map((d, i) => ({ label: d.label, value: values[i].trim() })), r: rules });
    setBusy(false);
    if (!r.error) onSaved?.();
    if (!r.error) setSaved(JSON.stringify([values, titles, texts]));
    setMsg(r.error ? { ok: false, text: errText(r.error.message) } : { ok: true, text: tr('Сохранено. Родители увидят новые значения сразу.') });
  };

  return (
    <>
      <p className="muted" style={{ marginBottom: 12 }}>
        {tr('Реквизиты и правила видят родители на экране «Оплата». Названия реквизитов менять нельзя, добавлять другие банковские поля без согласования с владельцем тоже. Пишите только утвержденные условия.')}
      </p>
      <h3>{tr('Реквизиты')}</h3>
      {initial.details.map((d, i) => (
        <label className="field" key={d.label}>{d.label}<input value={values[i]} maxLength={200} onChange={e => setValues(v => v.map((x, j) => (j === i ? e.target.value : x)))} /></label>
      ))}
      <h3>{tr('Правила')}</h3>
      {titles.map((t, i) => (
        <div className="ks-card" key={i}>
          <label className="field">{tr('Заголовок раздела {x}', { x: i + 1 })}<input value={t} maxLength={200} onChange={e => setTitles(v => v.map((x, j) => (j === i ? e.target.value : x)))} /></label>
          <ExpandableTextarea label={tr('Пункты раздела {x} (каждый с новой строки)', { x: i + 1 })} rows={6} value={texts[i]} onChange={val => setTexts(v => v.map((x, j) => (j === i ? val : x)))} />
        </div>
      ))}
      {!own && titles.length < 20 && (
        <button type="button" className="ks-btn secondary" style={{ marginBottom: 12 }} disabled={busy} onClick={() => { setTitles(v => [...v, '']); setTexts(v => [...v, '']); }}>{tr('Добавить раздел')}</button>
      )}
      {!own && titles.length > 1 && (
        <button type="button" className="ks-btn secondary" style={{ marginBottom: 12 }} disabled={busy} onClick={() => { setTitles(v => v.slice(0, -1)); setTexts(v => v.slice(0, -1)); }}>{tr('Убрать последний раздел')}</button>
      )}
      {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
      <button type="button" className="ks-btn" disabled={busy || invalid} onClick={() => void save()}>{tr('Сохранить')}</button>
      {own && <>
        <div style={{ height: 8 }} />
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={reset}>{tr('Вернуть утвержденные значения')}</button>
      </>}
    </>
  );
}

// Для администратора (миграция 0099): реквизиты и правила оплаты, которые видит родитель, без релиза приложения.
export default function PaymentInfoEditor() {
  const state = usePaymentInfo();
  const club = useClubProfile();
  const content = useClubContent();
  const own = content === 'own';
  const [published, setPublished] = useState(false);
  return (
    <main className="page">
      <h1>{tr('Реквизиты и правила оплаты')}</h1>
      {content === 'unknown' && (state.status === 'ready' || state.status === 'empty') ? (
        club.status === 'error'
          ? <p role="alert" className="error">{tr('Не удалось загрузить паспорт клуба.')} <button type="button" className="link-btn" onClick={club.retry}>{tr('Повторить')}</button></p>
          : <section className="ks-card ks-skel" aria-busy="true" style={{ minHeight: 120 }} />
      ) : state.status === 'ready' ? (
        <>
          <p className="muted">{tr('Последнее обновление: {x}.', { x: updatedLabel(state.info.updatedAt) })}</p>
          <Form initial={state.info} own={own} />
        </>
      ) : state.status === 'empty' ? (
        <>
          {!published && <p role="status">{own ? tr('Реквизиты еще не опубликованы. Проверьте начальные значения перед сохранением.') : tr('Реквизиты еще не опубликованы. Заполните их: родители увидят только то, что вы сохраните.')}</p>}
          <Form initial={own ? FALLBACK_PAYMENT_INFO : BLANK_PAYMENT_INFO} own={own} onSaved={() => setPublished(true)} />
        </>
      ) : <PaymentInfoNotice {...state} />}
    </main>
  );
}
