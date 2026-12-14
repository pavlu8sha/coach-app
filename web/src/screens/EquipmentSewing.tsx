import { useCallback, useEffect, useRef, useState } from 'react';
import { coachError, fmtDate, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { Failure, Loading } from './Message';
import { ORDER_STATUSES, orderStatusLabel } from '../lib/equipment';
import { tr } from '../i18n';

// Экран «К пошиву» (0241): сводка позиция/размер по новым заказам, «Скопировать» и отметка «Передано в пошив».
// Данные считает сервер (eq_sewing_summary); отметка передает идентификаторы строк, которые админ видел на экране.
interface SewingRow { kit: string; size: string | null; qty: number; orders: number }
interface SewingLine { line_id: string; order_id: string; player: string | null; group: string | null; kit: string; size: string | null; qty: number; inscription: string | null; number: string | null; source: string }
interface SewingBatch { id: string; created_at: string; by: string | null; qty: number; can_undo: boolean }
interface SewingSent { line_id: string; order_id: string; player: string | null; group: string | null; kit: string; size: string | null; qty: number; batch_at: string }
interface Summary { rows: SewingRow[]; lines: SewingLine[]; total_qty: number; total_orders: number; batches: SewingBatch[]; sent?: SewingSent[] }

const newReqKey = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.floor(Math.random() * 16); return (c === 'x' ? r : (r & 3) | 8).toString(16); });
const sizeText = (s: string | null) => s ?? tr('без размера');
// Распознанный размер: пусто, рост из 2-3 цифр (128, 140) или буквенный XXS…XXXL. Остальное (свободный текст старых заказов) нужно уточнить.
export const isPlainSize = (s: string | null) => s === null || /^(\d{2,3}|XXS|XS|S|M|L|XL|XXL|XXXL)$/i.test(s.trim());

const sewingError = (m: string) =>
  m.includes('bad transition') ? tr('Статус можно менять только на один шаг вперед (назад — в карточке заказа).')
  : m.includes('not all issued') ? tr('Статус «Выдан» можно поставить, только когда выданы все вещи заказа.')
  :   m.includes('already sent') ? tr('Часть позиций уже передана: список обновлен, проверьте его и повторите.')
  : m.includes('order cancelled') ? tr('Один из заказов отменен: список обновлен, проверьте его и повторите.')
  : m.includes('not eligible') ? tr('Статус одного из заказов изменился: список обновлен, проверьте его и повторите.')
  : m.includes('line not found') ? tr('Состав заказов изменился: список обновлен, проверьте его и повторите.')
  : m.includes('bad lines') ? tr('Нечего передавать или список слишком большой (не больше 500 позиций за раз).')
  : m.includes('not latest') ? tr('Отменить можно только последнюю передачу.')
  : m.includes('already undone') || m.includes('batch not found') ? tr('Эта передача уже отменена или не найдена: список обновлен.')
  : m.includes('request id reused') ? tr('Эта передача уже была отправлена. Обновите список.')
  : m.includes('Could not find the function') ? tr('Экран «К пошиву» еще не установлен в базе (миграция 0241).')
  : coachError(m);

// Текст для кнопки «Скопировать»: без имен детей, только распознанные размеры; неясные упоминаются одной строкой.
export function sewingCopyText(rows: SewingRow[], totalQty: number, date: string, unclear = 0): string {
  const kits: string[] = [];
  rows.forEach(r => { if (!kits.includes(r.kit)) kits.push(r.kit); });
  const body = kits.map(k => `${k} — ${rows.filter(r => r.kit === k).map(r => `${sizeText(r.size)}: ${r.qty}`).join(', ')}`);
  return [tr('К пошиву, {x}', { x: fmtDate(date) }), ...body, tr('Итого: {totalQty} шт.', { totalQty }), ...(unclear > 0 ? [tr('Не включено, размер нужно уточнить: {unclear} поз.', { unclear })] : [])].join('\n');
}

// Кнопка входа на экране списка экипировки; число штук берется с сервера, при ошибке кнопка остается без числа.
export function SewingEntry({ onOpen }: { onOpen: () => void }) {
  const [qty, setQty] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void Promise.resolve(supabase.rpc('eq_sewing_summary')).then(r => {
      const d = (r as { data: Summary | null; error: unknown }).data;
      if (alive && d && typeof d.total_qty === 'number') setQty(d.total_qty);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return <button type="button" className="ks-btn secondary" onClick={onOpen}>{qty ? tr('К пошиву · {qty}', { qty }) : tr('К пошиву')}</button>;
}

export default function EquipmentSewing({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const reqKey = useRef<string | null>(null);
  const { ask, dialog } = useConfirm();
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [stBusy, setStBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await supabase.rpc('eq_sewing_summary');
    if (r.error) return setError(sewingError(r.error.message));
    setError(null);
    setData(r.data as Summary);
  }, []);
  useEffect(() => { void load(); }, [load, reload]);
  // Статусы заказов экрана (С1): одним запросом; при сбое кнопок статуса просто нет
  const orderIds = data ? [...new Set(data.lines.map(l => l.order_id))].sort().join(',') : '';
  useEffect(() => {
    if (!orderIds) return;
    let alive = true;
    void Promise.resolve(supabase.from('equipment_orders').select('id, status').in('id', orderIds.split(','))).then(r => {
      const rows = (r as { data: { id: string; status: string }[] | null }).data;
      if (alive && rows) setStatuses(Object.fromEntries(rows.map(x => [x.id, x.status])));
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [orderIds, reload]);

  if (error && !data) return <Failure title={tr('Не удалось загрузить список «К пошиву»')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={<BackNav onBack={onBack} managed />} />;
  if (!data) return <main className="page"><BackNav onBack={onBack} managed /><Loading /></main>;

  // Только распознанные размеры идут в таблицу, копирование и передачу; свободный текст размера показывается отдельно (У1–У3, У7)
  const plainRows = data.rows.filter(r => isPlainSize(r.size));
  const plainLines = data.lines.filter(l => isPlainSize(l.size));
  const unclear = data.lines.filter(l => !isPlainSize(l.size));
  const sent = data.sent ?? []; // передано в пошив, но не выдано (0263); у старого сервера ключа нет
  const plainQty = plainRows.reduce((n, r) => n + r.qty, 0);
  const plainOrders = new Set(plainLines.map(l => l.order_id)).size;
  const kits: string[] = [];
  plainRows.forEach(r => { if (!kits.includes(r.kit)) kits.push(r.kit); });

  const copy = async () => {
    setMsg(null);
    const text = sewingCopyText(plainRows, plainQty, today(), unclear.length);
    try {
      await navigator.clipboard.writeText(text);
      setManual(null);
      setMsg({ ok: true, text: tr('Список скопирован.') });
    } catch {
      setManual(text);
      setMsg({ ok: false, text: tr('Не удалось скопировать автоматически: выделите текст ниже и скопируйте его вручную.') });
    }
  };

  const mark = async () => {
    if (busy || plainLines.length === 0) return;
    if (!(await ask({
      title: tr('Передать в пошив?'),
      lines: [[tr('Штук'), String(plainQty)], [tr('Заказов'), String(plainOrders)]],
      note: tr('Эти позиции пропадут из списка. Если ошиблись, передачу можно отменить в блоке «Передано раньше».'),
      confirmLabel: tr('Передать'),
    }))) return;
    setBusy(true);
    setMsg(null);
    reqKey.current ??= newReqKey();
    const r = await supabase.rpc('eq_sewing_mark', { line_ids: plainLines.map(l => l.line_id), req: reqKey.current });
    setBusy(false);
    if (r.error) {
      // ответ базы известен (отказ): ключ больше не нужен; при сбое сети ключ сохраняется, повтор не создаст вторую передачу
      reqKey.current = null;
      setMsg({ ok: false, text: sewingError(r.error.message) });
      setReload(n => n + 1);
      return;
    }
    reqKey.current = null;
    setMsg({ ok: true, text: tr('Передано в пошив: {x} шт.', { x: (r.data as { qty: number }).qty }) });
    setReload(n => n + 1);
  };

  const stepsOf = (cur: string) => ORDER_STATUSES.map(x => x.value as string).indexOf(cur);
  // С2–С3: на один шаг или сразу в «Готов к выдаче» (цепочка вызовов eq_set_order_status; на ошибке останавливается)
  const changeStatus = async (l: SewingLine, target: 'next' | 'ready') => {
    const cur = statuses[l.order_id];
    const i = stepsOf(cur);
    const goal = target === 'ready' ? stepsOf('ready') : i + 1;
    if (busy || stBusy || i < 0 || goal <= i) return;
    if (!(await ask({
      title: tr('Изменить статус заказа?'),
      lines: [[tr('Игрок'), l.player ?? tr('Игрок')], [tr('Было'), orderStatusLabel(cur)], [tr('Станет'), orderStatusLabel(ORDER_STATUSES[goal].value)]],
      note: goal >= stepsOf('sewing') ? tr('Статус меняется у всего заказа. Заказ уйдет из списка «К пошиву». Назад статус возвращается в карточке заказа.') : tr('Статус меняется у всего заказа.'),
      confirmLabel: tr('Изменить'),
    }))) return;
    setStBusy(true);
    setMsg(null);
    let failed: string | null = null;
    for (let k = i + 1; k <= goal && !failed; k++) {
      const r = await supabase.rpc('eq_set_order_status', { o: l.order_id, st: ORDER_STATUSES[k].value });
      if (r.error) failed = sewingError(r.error.message);
    }
    setStBusy(false);
    setMsg(failed ? { ok: false, text: tr('{x}: {failed}', { x: l.player ?? tr('Заказ'), failed }) } : { ok: true, text: tr('Статус заказа изменен.') });
    setReload(n => n + 1);
  };
  const statusRow = (l: SewingLine) => {
    const cur = statuses[l.order_id];
    const i = stepsOf(cur);
    if (i < 0 || i >= stepsOf('ready')) return cur ? <Pill>{orderStatusLabel(cur)}</Pill> : null;
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Pill>{orderStatusLabel(cur)}</Pill>
        <button type="button" className="ks-btn sm secondary" disabled={stBusy || busy} onClick={() => void changeStatus(l, 'next')}>{tr('Дальше: {x}', { x: orderStatusLabel(ORDER_STATUSES[i + 1].value) })}</button>
        {i < stepsOf('sewing') && <button type="button" className="ks-btn sm secondary" disabled={stBusy || busy} onClick={() => void changeStatus(l, 'ready')}>{tr('Сразу в «Готов к выдаче»')}</button>}
      </div>
    );
  };

  const unmark = async (b: SewingBatch) => {
    if (busy) return;
    if (!(await ask({
      title: tr('Отменить передачу?'),
      lines: [[tr('Передано'), fmtDate(b.created_at.slice(0, 10))], [tr('Штук'), String(b.qty)], [tr('Кто'), b.by]],
      note: tr('Позиции вернутся в список «К пошиву».'),
      confirmLabel: tr('Отменить передачу'),
      danger: true,
    }))) return;
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('eq_sewing_unmark', { batch: b.id });
    setBusy(false);
    if (r.error) setMsg({ ok: false, text: sewingError(r.error.message) });
    else setMsg({ ok: true, text: tr('Передача отменена, позиции вернулись в список.') });
    setReload(n => n + 1);
  };

  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('К пошиву')}</h1>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {plainLines.length === 0 && unclear.length === 0 ? (
        <EmptyState icon="box" title={tr('Нечего передавать в пошив')} text={tr('Новые заказы появятся здесь сами.')} />
      ) : (
        <>
          <p className="muted">{tr('Нажмите «Передано в пошив», когда отправили список мастеру: позиции уйдут из списка.')}</p>
          {unclear.length > 0 && (
            <section className="ks-card" style={{ marginBottom: 12 }}>
              <div className="ks-line"><b>{tr('Размер нужно уточнить')}</b><span className="muted">{tr('{unclearN} поз.', { unclearN: unclear.length })}</span></div>
              <p className="muted" style={{ marginBottom: 14 }}>{tr('Эти позиции не будут переданы, пока размер не исправлен в заказе.')}</p>
              {unclear.map(l => (
                <div className="ks-line" key={l.line_id} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2, marginBottom: 14 }}>
                  <span><b>{l.player ?? tr('Игрок')}</b>{l.group ? ` · ${l.group}` : ''}</span>
                  <span className="muted">{l.kit}: «{l.size}»{l.qty > 1 ? ` × ${l.qty}` : ''}</span>
                  {statusRow(l)}
                </div>
              ))}
            </section>
          )}
          {plainRows.length > 0 && (
            <>
              <div className="ks-tile" style={{ marginBottom: 12 }}><b>{tr('{plainQty} шт.', { plainQty })}</b>{tr('ждут передачи в пошив · заказов: {n}', { n: plainOrders })}{unclear.length > 0 ? tr(' · еще {unclearN} поз. с неясным размером', { unclearN: unclear.length }) : ''}</div>
              {kits.map(k => {
                const rs = plainRows.filter(r => r.kit === k);
                return (
                  <section className="ks-card" key={k} style={{ marginBottom: 12 }}>
                    <div className="ks-line"><b>{k}</b><span className="muted">{tr('{plainQty} шт.', { plainQty: rs.reduce((n, r) => n + r.qty, 0) })}</span></div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {rs.map(r => <Pill key={`${k}|${r.size ?? ''}`}>{sizeText(r.size)} × {r.qty}</Pill>)}
                    </div>
                  </section>
                );
              })}
              <details style={{ marginBottom: 12 }}>
                <summary>{tr('По игрокам (с надписью и номером)')}</summary>
                {plainLines.map(l => (
                  <div className="ks-line" key={l.line_id} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2, marginBottom: 14 }}>
                    <b>{l.player ?? tr('Игрок')}</b>
                    <span className="muted">{[l.group, `${l.kit} ${sizeText(l.size)}${l.qty > 1 ? ` × ${l.qty}` : ''}`, l.inscription ? `«${l.inscription}»` : null, l.number ? `№${l.number}` : null].filter(Boolean).join(' · ')}</span>
                    {statusRow(l)}
                  </div>
                ))}
              </details>
              <div className="ks-pair" style={{ marginBottom: 12 }}>
                <button type="button" className="ks-btn secondary" onClick={() => void copy()}>{tr('Скопировать')}</button>
                <button type="button" className="ks-btn" disabled={busy} onClick={() => void mark()}>{tr('Передано в пошив')}</button>
              </div>
            </>
          )}
          {manual && <div role="region" aria-label={tr('Текст для копирования')}><pre className="ks-line" tabIndex={0} style={{ whiteSpace: 'pre-wrap', userSelect: 'all', marginBottom: 12 }}>{manual}</pre></div>}
        </>
      )}
      {(data.batches.length > 0 || sent.length > 0) && (
        <details>
          <summary>{tr('Передано раньше')}</summary>
          {data.batches.map(b => (
            <div className="ks-line" key={b.id} style={{ flexWrap: 'wrap' }}>
              <span>{fmtDate(b.created_at.slice(0, 10))} · {b.by ?? '—'} · {tr('{plainQty} шт.', { plainQty: b.qty })}</span>
              {b.can_undo && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void unmark(b)}>{tr('Отменить')}</button>}
            </div>
          ))}
          {sent.length > 0 && (
            <>
              <p className="ks-label" style={{ marginTop: 12 }}>{tr('Передано в пошив, еще не выдано: {sentN} поз.', { sentN: sent.length })}</p>
              {sent.map(l => (
                <div key={l.line_id} style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 14 }}>
                  <b>{l.player ?? tr('Игрок')}</b>
                  <span className="muted">{`${l.group ? `${l.group} · ` : ''}${l.kit} ${l.size ?? tr('без размера')} × ${l.qty} · ${tr('передано {x}', { x: fmtDate(l.batch_at.slice(0, 10)) })}`}</span>
                </div>
              ))}
            </>
          )}
        </details>
      )}
      {dialog}
    </main>
  );
}
