import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sheetCardStyle, sheetOverlayStyle, useBodyScrollLock } from './ConfirmSheet';
import { tr } from '../i18n';

// Закрытие долга без поступления денег (#260): вид и причина обязательны, пишутся в абонемент вместе с автором и датой (миграция 0100).
import type { ClosureKind } from '../lib/monthlyFinance';
export type { ClosureKind } from '../lib/monthlyFinance';
export const CLOSURE_LABELS: Record<ClosureKind, string> = { discount: tr('Скидка'), forgiven: tr('Долг прощен'), paid_elsewhere: tr('Оплачено вне приложения') };
export const CLOSURE_HINTS: Record<ClosureKind, string> = {
  discount: tr('Платит меньше или не платит по договоренности.'),
  forgiven: tr('Долг списан, месяц не показывается в должниках.'),
  paid_elsewhere: tr('Деньги получены не через приложение, платеж не записан.'),
};

/** Флаги абонемента для вида закрытия: «прощен» ставит written_off, остальное discount. Деньги не пишутся ни в одном случае. */
export function closureFlags(kind: ClosureKind): { discount: boolean; written_off: boolean } {
  return kind === 'forgiven' ? { discount: false, written_off: true } : { discount: true, written_off: false };
}

export interface ClosureRequest {
  title: string;
  lines?: [string, string | null | undefined][];
  defaultKind?: ClosureKind;
  /** Только причина, без выбора вида (скидка на взнос сбора или матча, #422): ответ всегда kind = 'discount'. */
  reasonOnly?: boolean;
  confirmLabel?: string;
  note?: string;
}
export interface ClosureAnswer { kind: ClosureKind; reason: string }

export function ClosureSheet({ title, lines = [], defaultKind = 'discount', reasonOnly = false, confirmLabel = tr('Закрыть без оплаты'), note = tr('Деньги не записываются, касса и выручка не меняются. Причина и автор сохранятся.'), onDone, onCancel }: ClosureRequest & { onDone: (a: ClosureAnswer) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<ClosureKind>(defaultKind);
  const [reason, setReason] = useState('');
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  const ok = reason.trim().length >= 3;
  useBodyScrollLock();
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} onClick={onCancel}
      style={sheetOverlayStyle}>
      <div className="ks-card" onClick={e => e.stopPropagation()} style={sheetCardStyle}>
        <h3 style={{ marginTop: 0, textAlign: 'center' }}>{title}</h3>
        {lines.filter(l => l[1]).map(([k, v]) => <p key={k} className="ks-muted" style={{ margin: '4px 0' }}>{k}: <b>{v}</b></p>)}
        {!reasonOnly && (
          <>
            <label className="field">{tr('Вид закрытия')}
              <select value={kind} onChange={e => setKind(e.target.value as ClosureKind)}>
                {(Object.keys(CLOSURE_LABELS) as ClosureKind[]).map(k => <option key={k} value={k}>{CLOSURE_LABELS[k]}</option>)}
              </select>
            </label>
            <p className="ks-muted" style={{ fontSize: 13, margin: '0 0 8px' }}>{CLOSURE_HINTS[kind]}</p>
          </>
        )}
        <label className="field">{tr('Причина (обязательно)')}
          <input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} placeholder={tr('Например: договоренность с родителем')} />
        </label>
        <p className="muted" style={{ fontSize: 13 }}>{note}</p>
        <div className="ks-actions" style={{ flexWrap: 'wrap' }}>
          <button ref={cancelRef} type="button" className="ks-btn secondary" style={{ flex: '1 1 120px' }} onClick={onCancel}>{tr('Отмена')}</button>
          <button type="button" className="ks-btn" style={{ flex: '1 1 120px' }} disabled={!ok} onClick={() => onDone({ kind: reasonOnly ? 'discount' : kind, reason: reason.trim() })}>{confirmLabel}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** `const a = await askClosure({...}); if (!a) return;` */
export function useClosure() {
  const [req, setReq] = useState<ClosureRequest | null>(null);
  const resolver = useRef<((a: ClosureAnswer | null) => void) | null>(null);
  const askClosure = useCallback((r: ClosureRequest) => new Promise<ClosureAnswer | null>(resolve => {
    resolver.current?.(null);
    resolver.current = resolve;
    setReq(r);
  }), []);
  const close = useCallback((a: ClosureAnswer | null) => { resolver.current?.(a); resolver.current = null; setReq(null); }, []);
  const closureDialog = req ? <ClosureSheet {...req} onDone={a => close(a)} onCancel={() => close(null)} /> : null;
  return { askClosure, closureDialog };
}
