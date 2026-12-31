import { Loading } from './Message';
import { useState } from 'react';
import { tmeHandle } from '../lib/clubProfile';
import { COPY_LABELS, updatedLabel, usePaymentInfo } from '../lib/paymentInfo';
import { useClubUrl } from '../ui/ClubLinks';
import { tr } from '../i18n';

const IBAN_RE = /^[A-Z]{2}\d{2}[A-Z0-9]{10,}$/;

// Упоминание контакта рассрочки (@имя из паспорта клуба, #1236) в тексте правил становится ссылкой.
function RuleText({ text }: { text: string }) {
  const url = useClubUrl('installment');
  const mention = tmeHandle(url);
  const i = mention ? text.indexOf(mention) : -1;
  if (!url || !mention || i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <a href={url} target="_blank" rel="noreferrer">{mention}</a>
      {text.slice(i + mention.length)}
    </>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'error'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('done');
      setTimeout(() => setState('idle'), 1800);
    } catch {
      setState('error');
    }
  };
  const text = state === 'done' ? tr('Скопировано') : state === 'error' ? tr('Не удалось') : tr('Скопировать');
  return (
    <button type="button" className="ks-btn secondary sm" aria-label={state === 'idle' ? tr('Скопировать: {label}', { label }) : text} onClick={() => void copy()}>
      {text}
    </button>
  );
}

export function PaymentInfoNotice({ status, retry }: {
  status: 'loading' | 'error' | 'invalid' | 'empty';
  retry: () => void;
}) {
  if (status === 'loading') return <Loading rows={2} />;
  const message = status === 'empty' ? tr('Клуб пока не опубликовал реквизиты.')
    : status === 'invalid' ? tr('Не удалось проверить реквизиты. Обратитесь к администратору клуба.')
    : tr('Не удалось загрузить актуальные реквизиты.');
  return (
    <section className="ks-card">
      <p role={status === 'empty' ? 'status' : 'alert'}>{message}</p>
      <button type="button" className="ks-btn secondary" onClick={retry}>{tr('Повторить загрузку реквизитов')}</button>
    </section>
  );
}

export default function PaymentInfo() {
  const state = usePaymentInfo();
  if (state.status !== 'ready') return <PaymentInfoNotice {...state} />;
  const { info } = state;
  return (
    <>
      <section className="ks-card ks-payment-info-panel" aria-labelledby="payment-details">
        <h2 id="payment-details">{tr('Реквизиты для оплаты')}</h2>
        <p className="muted" style={{ marginTop: 0 }}>{tr('Перевод по реквизитам ниже. IBAN и имя получателя можно скопировать одним нажатием.')}</p>
        {info.details.map(d => (
          <div key={d.label} style={{ marginTop: 12 }}>
            <div className="muted" style={{ fontSize: 13 }}>{d.label}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 2 }}>
              {/* IBAN целиком в одну строку; если вместе с кнопкой не помещается, кнопка уходит на следующую строку, а не наезжает на номер */}
              <b style={IBAN_RE.test(d.value) ? { whiteSpace: 'nowrap' } : { overflowWrap: 'anywhere', minWidth: 0 }}>{d.value}</b>
              {COPY_LABELS.has(d.label) && <CopyButton value={d.value} label={d.label} />}
            </div>
          </div>
        ))}
      </section>
      <details className="ks-details ks-card ks-payment-info-panel" aria-labelledby="payment-rules">
        <summary><h2 id="payment-rules" style={{ margin: 0 }}>{tr('Правила оплаты')}</h2></summary>
        {info.rules.map(r => (
          <div key={r.title}>
            <h3>{tr(r.title)}</h3>
            <ul className="ks-checks plain">
              {r.items.map(t => <li key={t}><RuleText text={tr(t)} /></li>)}
            </ul>
          </div>
        ))}
        <p className="ks-hint">{tr('Правила и реквизиты обновлены: {x}', { x: updatedLabel(info.updatedAt) })}</p>
      </details>
    </>
  );
}
