import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { today } from '../lib/coach';

// Форма заказа экипировки родителем (#652, этап 7б; docs/acceptance/eq-652-stage7b-parent-order-forms-2026-12-05.md).
// Цену, итог, скидку за комплект, площадку и статус считает сервер (eq_parent_create_order, eq_parent_edit_order); здесь только выбор позиций, размеров и количества.

/** Позиция без выбора размера (шапка, носки, гетры): в списке размеров клуба одна запись «Единый». */
export const ONE_SIZE = 'Единый';
export const isOneSize = (list: string[] | undefined) => !!list && list.length === 1 && list[0] === ONE_SIZE;

export interface FormLine { kit: string; size: string; quantity: number }
export interface FormOrder { id: string; player_id: string; inscription: string | null; number: string | null; lines: { kit: string; size: string | null; quantity: number; unit_price: number }[] }
interface Kit { kit: string; price: number }
const NBSP = ' ';
const money = (n: number) => `${Math.round(n * 100) / 100}${NBSP}₾`;
const newReq = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.floor(Math.random() * 16); return (c === 'x' ? r : (r & 3) | 8).toString(16); });

/** Понятный текст по ошибке сервера; сырой текст базы родителю не показывается. */
export function parentOrderError(message: string | undefined, code?: string): { text: string; stale: boolean; newKey: boolean } {
  const m = String(message ?? '');
  const t = (text: string, stale = false, newKey = false) => ({ text, stale, newKey });
  if (m.includes('parent order disabled') || code === '55000') return t('Приём заказов сейчас закрыт.', true);
  if (m.includes('order locked')) return t('Заказ уже принят в работу или по нему есть оплата: изменить его нельзя. Если нужна помощь, напишите администратору.', true);
  if (m.includes('forbidden') || code === '42501') return t('Нет доступа к этому ребёнку или заказу.', true);
  if (m.includes('size list missing')) return t('Для этой вещи не заданы размеры. Напишите администратору.');
  if (m.includes('bad size')) return t('Размер указан неверно: выберите размер из списка.');
  if (m.includes('kit not in catalog')) return t('Этой вещи нет в каталоге.', true);
  if (m.includes('request id reused')) return t('Этот заказ уже отправлялся с другим составом. Проверьте список заказов.', true, true);
  if (m.includes('no items')) return t('Выберите хотя бы одну вещь.');
  if (m.includes('bad quantity')) return t('Количество вещи: целое число от 1 до 10.');
  if (m.includes('too many lines')) return t('В заказе не больше 20 вещей.');
  if (m.includes('bad inscription')) return t('Надпись не длиннее 40 знаков.');
  if (m.includes('bad number')) return t('Номер не длиннее 40 знаков.');
  if (m.includes('bad reason')) return t('Причина не длиннее 200 знаков.');
  return t('Не удалось отправить, повторите. Данные формы сохранены.');
}

export default function ParentOrderForm({ kids, order, onClose, onDone, onStale }: {
  kids: { id: string; name: string }[]; order?: FormOrder; onClose: () => void; onDone: (notice: string) => void; onStale: () => void;
}) {
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [sizes, setSizes] = useState<Record<string, string[]>>({});
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [player, setPlayer] = useState(order?.player_id ?? kids[0]?.id ?? '');
  const [lines, setLines] = useState<FormLine[]>(order ? order.lines.map(l => ({ kit: l.kit, size: l.size ?? '', quantity: l.quantity })) : [{ kit: '', size: '', quantity: 1 }]);
  const [insc, setInsc] = useState(order?.inscription ?? '');
  const [num, setNum] = useState(order?.number ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const busyRef = useRef(false);
  const req = useRef(newReq()); // ключ запроса: прежний до успеха или закрытия формы (повтор после сбоя не создаёт второй заказ)
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  useEffect(() => {
    let live = true;
    setLoadError(false);
    void Promise.all([
      supabase.from('equipment_catalog').select('kit, price, valid_from').lte('valid_from', today()).order('valid_from', { ascending: false }),
      supabase.rpc('eq_kit_sizes'),
    ]).then(([c, s]: any[]) => {
      if (!live) return;
      if (c.error || s.error) return setLoadError(true);
      const seen = new Map<string, Kit>();
      ((c.data ?? []) as { kit: string; price: number }[]).forEach(k => { if (!seen.has(k.kit)) seen.set(k.kit, { kit: k.kit, price: Number(k.price) }); });
      const by: Record<string, string[]> = {};
      ((s.data ?? []) as { kit: string; size: string; sort: number }[]).forEach(r => { (by[r.kit] ??= []).push(r.size); });
      setSizes(by);
      setKits([...seen.values()].sort((a, b) => a.kit.localeCompare(b.kit, 'ru')));
    }).catch(() => { if (live) setLoadError(true); });
    return () => { live = false; };
  }, [reload]);

  const price = (kit: string) => order?.lines.find(l => l.kit === kit)?.unit_price ?? kits?.find(k => k.kit === kit)?.price ?? 0;
  const total = lines.reduce((s, l) => s + (l.kit ? price(l.kit) * l.quantity : 0), 0);
  const complete = lines.length > 0 && lines.every(l => l.kit && l.size);
  const setLine = (i: number, patch: Partial<FormLine>) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const norm = (ls: FormLine[]) => JSON.stringify(ls.map(l => [l.kit, l.size, l.quantity]));
  const unchanged = !!order && norm(lines) === norm(order.lines.map(l => ({ kit: l.kit, size: l.size ?? '', quantity: l.quantity }))) && (insc.trim() || null) === ((order.inscription ?? '').trim() || null) && (num.trim() || null) === ((order.number ?? '').trim() || null);

  const submit = async () => {
    if (busyRef.current || !complete) return;
    if (order && unchanged) return onClose();
    busyRef.current = true; setBusy(true); setErr(null);
    const payload = lines.map(l => ({ kit: l.kit, size: l.size, quantity: l.quantity }));
    let r: any;
    try {
      r = order
        ? await supabase.rpc('eq_parent_edit_order', { o: order.id, lines: payload, insc, num })
        : await supabase.rpc('eq_parent_create_order', { p: player, lines: payload, insc, num, req: req.current });
    } catch { r = { error: { message: 'network' } }; }
    busyRef.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (r?.error) {
      const e = parentOrderError(r.error.message, r.error.code);
      if (e.newKey) req.current = newReq();
      setErr(e.text);
      if (e.stale) onStale();
      return;
    }
    onDone(order ? 'Заказ изменён' : 'Заказ оформлен');
  };

  if (loadError) {
    return (
      <section className="ks-card" style={{ padding: 14, display: 'grid', gap: 8 }}>
        <div role="alert">Не удалось загрузить каталог экипировки.</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="ks-btn" onClick={() => setReload(n => n + 1)}>Повторить</button>
          <button type="button" className="ks-btn secondary" onClick={onClose}>Закрыть</button>
        </div>
      </section>
    );
  }
  if (!kits) return <section className="ks-card" role="status" aria-label="Загрузка" style={{ padding: 14, minHeight: 220 }}><span className="ks-muted">Загрузка…</span></section>;

  const kidName = kids.find(k => k.id === player)?.name ?? '';
  return (
    <form className="ks-card" aria-label={order ? 'Изменить заказ' : 'Новый заказ'} style={{ padding: 14, display: 'grid', gap: 10 }} onSubmit={e => { e.preventDefault(); void submit(); }}>
      <b>{order ? 'Изменить заказ' : 'Новый заказ'}</b>
      {order ? <div className="ks-muted">{kidName}</div> : kids.length > 1
        ? <label className="field">Ребёнок<select aria-label="Ребёнок" value={player} onChange={e => setPlayer(e.target.value)}>{kids.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}</select></label>
        : <div className="ks-muted">{kidName}</div>}
      {lines.map((l, i) => {
        const list = sizes[l.kit] ?? [];
        const opts = l.size && !list.includes(l.size) ? [l.size, ...list] : list;
        return (
          <div key={i} style={{ display: 'grid', gap: 6 }}>
            <label className="field">Позиция {i + 1}
              <select aria-label={`Позиция ${i + 1}`} value={l.kit} onChange={e => setLine(i, { kit: e.target.value, size: isOneSize(sizes[e.target.value]) ? ONE_SIZE : '' })}>
                <option value="">Выберите</option>
                {kits.map(k => { const none = !(sizes[k.kit]?.length); return <option key={k.kit} value={k.kit} disabled={none && k.kit !== l.kit}>{k.kit}, {money(k.price)}{none ? ' (размеры не заданы)' : ''}</option>; })}
              </select>
            </label>
            <div className="ks-pair">
              {isOneSize(list)
                ? <div className="field"><span>Размер</span><span className="ks-muted">Один размер для всех</span></div>
                : <label className="field">Размер {i + 1}
                  <select aria-label={`Размер ${i + 1}`} value={l.size} disabled={!l.kit} onChange={e => setLine(i, { size: e.target.value })}>
                    <option value="">Выберите</option>
                    {opts.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>}
              <label className="field">Количество {i + 1}
                <select aria-label={`Количество ${i + 1}`} value={l.quantity} onChange={e => setLine(i, { quantity: Number(e.target.value) })}>
                  {Array.from({ length: 10 }, (_, n) => n + 1).map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
            <button type="button" className="ks-btn secondary" aria-label={`Убрать вещь ${i + 1}`} disabled={lines.length <= 1} onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>Убрать</button>
          </div>
        );
      })}
      <button type="button" className="ks-btn secondary" disabled={lines.length >= 20} onClick={() => setLines(ls => [...ls, { kit: '', size: '', quantity: 1 }])}>Добавить вещь</button>
      <label className="field">Надпись<input aria-label="Надпись" value={insc} maxLength={40} onChange={e => setInsc(e.target.value)} /></label>
      <label className="field">Номер<input aria-label="Номер" value={num} maxLength={40} onChange={e => setNum(e.target.value)} /></label>
      <div>По каталогу: <b>{money(total)}</b><div className="ks-muted">Скидку за комплект посчитает клуб.</div></div>
      {err && <div role="alert">{err}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" className="ks-btn" disabled={busy || !complete}>{order ? 'Сохранить' : 'Оформить заказ'}</button>
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={onClose}>Закрыть</button>
      </div>
    </form>
  );
}
