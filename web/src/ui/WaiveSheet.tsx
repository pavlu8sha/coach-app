import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sheetCardStyle, sheetOverlayStyle, useBodyScrollLock } from './ConfirmSheet';
import { fmtDate } from '../lib/coach';
import { tr } from '../i18n';

// Закрытие без оплаты доп. тренировки и визита за плату (#723, миграция 0351). Это не платеж: касса и журнал оплат не меняются.
// Основания решил владелец 19.11.2026: бесплатное посещение по решению клуба или индивидуальное освобождение (причина обязательна).
export type WaiveReason = 'club_free' | 'individual';
export const WAIVE_LABELS: Record<WaiveReason, string> = {
  club_free: tr('Бесплатное посещение по решению клуба'),
  individual: tr('Индивидуальное освобождение от оплаты'),
};
export interface WaiveAnswer { reason: WaiveReason; comment: string }
export interface WaiveRequest { title: string; lines?: [string, string | null | undefined][] }

/** Детали закрытия: возвращаются только разрешённому сотруднику, не из открытых таблиц. */
export interface Waived { waived_reason?: WaiveReason | null; waived_comment?: string | null; waived_at?: string | null; waiver?: { display_name: string | null } | null }

/** Строка истории: «Закрыто без оплаты: основание · причина · кто · дата». */
export function waivedLine(w: Waived): string {
  if (!w.waived_reason) return '';
  const parts = [WAIVE_LABELS[w.waived_reason], w.waived_comment?.trim() || null, w.waiver?.display_name || null, w.waived_at ? fmtDate(w.waived_at.slice(0, 10)) : null].filter(Boolean);
  return `${tr('Закрыто без оплаты')}: ${parts.join(' · ')}`;
}

/** Ошибки сервера закрытия на понятном языке; остальное отдает fallback. */
export function waiveError(m: string, fallback: (m: string) => string): string {
  return m.includes('comment required') ? tr('Для индивидуального освобождения укажите причину.')
    : m.includes('comment too long') ? tr('Причина длиннее 500 знаков.')
    : m.includes('bad reason') ? tr('Выберите основание.')
    : m.includes('already paid') ? tr('Запись уже оплачена деньгами. Сначала отмените оплату.')
    : m.includes('nothing to waive') ? tr('Занятие бесплатное, закрывать нечего.')
    : m.includes('bad amount') ? tr('Сумма 0 не оплата. Чтобы закрыть без денег, нажмите «Закрыть без оплаты».')
    : fallback(m);
}

export function WaiveSheet({ title, lines = [], onDone, onCancel }: WaiveRequest & { onDone: (a: WaiveAnswer) => void; onCancel: () => void }) {
  const [reason, setReason] = useState<WaiveReason>('club_free');
  const [comment, setComment] = useState('');
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const name = useId();
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  useBodyScrollLock();
  const ok = reason === 'club_free' || comment.trim().length > 0;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} onClick={onCancel} style={sheetOverlayStyle}>
      <div className="ks-card" onClick={e => e.stopPropagation()} style={sheetCardStyle}>
        <h3 style={{ marginTop: 0, textAlign: 'center' }}>{title}</h3>
        {lines.filter(l => l[1]).map(([k, v]) => <p key={k} className="ks-muted" style={{ margin: '4px 0', overflowWrap: 'anywhere' }}>{k}: <b>{v}</b></p>)}
        <fieldset style={{ border: 0, padding: 0, margin: '12px 0 4px' }}>
          <legend className="ks-muted" style={{ fontSize: 13, marginBottom: 6 }}>{tr('Основание')}</legend>
          {(Object.keys(WAIVE_LABELS) as WaiveReason[]).map(r => (
            <label key={r} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', margin: '6px 0', minWidth: 0 }}>
              <input type="radio" name={name} value={r} checked={reason === r} onChange={() => setReason(r)} style={{ flex: '0 0 auto', marginTop: 3 }} />
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{WAIVE_LABELS[r]}</span>
            </label>
          ))}
        </fieldset>
        <label className="field">{reason === 'individual' ? tr('Причина (обязательно)') : tr('Комментарий (необязательно)')}
          <input value={comment} maxLength={500} onChange={e => setComment(e.target.value)} placeholder={reason === 'individual' ? tr('Например: договоренность с семьей') : ''} />
        </label>
        <p className="muted" style={{ fontSize: 13 }}>{tr('Это не оплата: касса и журнал оплат не меняются, долг родителя закрывается. Основание, автор и время сохранятся.')}</p>
        <div className="ks-actions" style={{ flexWrap: 'wrap' }}>
          <button ref={cancelRef} type="button" className="ks-btn secondary" style={{ flex: '1 1 120px' }} onClick={onCancel}>{tr('Отмена')}</button>
          <button type="button" className="ks-btn" style={{ flex: '1 1 120px' }} disabled={!ok} onClick={() => onDone({ reason, comment: comment.trim() })}>{tr('Закрыть без оплаты')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** `const a = await askWaive({...}); if (!a) return;` */
export function useWaive() {
  const [req, setReq] = useState<WaiveRequest | null>(null);
  const resolver = useRef<((a: WaiveAnswer | null) => void) | null>(null);
  const askWaive = useCallback((r: WaiveRequest) => new Promise<WaiveAnswer | null>(resolve => {
    resolver.current?.(null);
    resolver.current = resolve;
    setReq(r);
  }), []);
  const close = useCallback((a: WaiveAnswer | null) => { resolver.current?.(a); resolver.current = null; setReq(null); }, []);
  const waiveDialog = req ? <WaiveSheet {...req} onDone={a => close(a)} onCancel={() => close(null)} /> : null;
  return { askWaive, waiveDialog };
}
