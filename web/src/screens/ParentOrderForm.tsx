import { currencySign } from '../lib/currency';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useOrderCatalog } from '../lib/useOrderCatalog';
import { tr } from '../i18n';
import { ParentEquipmentCatalog } from './ParentEquipmentCatalog';
import ParentOrderReview from './ParentOrderReview';
import ParentProductDetail, { type ProductSelection } from './ParentProductDetail';

// Форма заказа экипировки родителем (#652, этап 7б; docs/acceptance/eq-652-stage7b-parent-order-forms-2026-12-05.md).
// Цену, итог, скидку за комплект, площадку и статус считает сервер (eq_parent_create_order, eq_parent_edit_order); здесь только выбор позиций, размеров и количества.

/** Позиция без выбора размера (шапка, носки, гетры): в списке размеров клуба одна запись «Единый». */
export const ONE_SIZE = 'Единый'; // значение размера из базы, не переводится
export const isOneSize = (list: string[] | undefined) => !!list && list.length === 1 && list[0] === ONE_SIZE;

export interface ExtraKid { player: string; lines: FormLine[]; insc: string; num: string }
export interface FormLine { kit: string; size: string; quantity: number }
type Preview = { owner: string; index: number; original: FormLine; kit: string };
export interface FormOrder { id: string; player_id: string; inscription: string | null; number: string | null; lines: { kit: string; size: string | null; quantity: number; unit_price: number }[] }
const NBSP = ' ';
const money = (n: number) => `${Math.round(n * 100) / 100}${NBSP}${currencySign()}`;
const newReq = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.floor(Math.random() * 16); return (c === 'x' ? r : (r & 3) | 8).toString(16); });

/** Понятный текст по ошибке сервера; сырой текст базы родителю не показывается. */
export function parentOrderError(message: string | undefined, code?: string): { text: string; stale: boolean; newKey: boolean } {
  const m = String(message ?? '');
  const t = (text: string, stale = false, newKey = false) => ({ text, stale, newKey });
  if (m.includes('parent order disabled') || code === '55000') return t(tr('Прием заказов сейчас закрыт.'), true);
  if (m.includes('order locked')) return t(tr('Заказ уже принят в работу или по нему есть оплата: изменить его нельзя. Если нужна помощь, напишите администратору.'), true);
  if (m.includes('forbidden') || code === '42501') return t(tr('Нет доступа к этому ребенку или заказу.'), true);
  if (m.includes('size list missing')) return t(tr('Для этой вещи не заданы размеры. Напишите администратору.'));
  if (m.includes('bad size')) return t(tr('Размер указан неверно: выберите размер из списка.'));
  if (m.includes('kit not in catalog')) return t(tr('Этой вещи нет в каталоге.'), true);
  if (m.includes('request id reused')) return t(tr('Этот заказ уже отправлялся с другим составом. Проверьте список заказов.'), true, true);
  if (m.includes('too many children')) return t(tr('В одном заказе не больше 10 детей.'));
  if (m.includes('duplicate player')) return t(tr('Один ребенок указан в заказе дважды.'));
  if (m.includes('no items')) return t(tr('Выберите хотя бы одну вещь.'));
  if (m.includes('bad quantity')) return t(tr('Количество вещи: целое число от 1 до 10.'));
  if (m.includes('too many lines')) return t(tr('В заказе не больше 20 вещей.'));
  if (m.includes('bad inscription')) return t(tr('Надпись не длиннее 40 знаков.'));
  if (m.includes('bad number')) return t(tr('Номер не длиннее 40 знаков.'));
  if (m.includes('bad reason')) return t(tr('Причина не длиннее 200 знаков.'));
  return t(tr('Не удалось отправить, повторите. Данные формы сохранены.'));
}

export default function ParentOrderForm({ kids, order, onClose, onDone, onStale }: {
  kids: { id: string; name: string }[]; order?: FormOrder; onClose: () => void; onDone: (notice: string) => void; onStale: () => void;
}) {
  const { kits: catalog, sizes, loadError, sizesLoading, refresh, productPhotos, photoError, refreshPhotos } = useOrderCatalog(!order);
  const kits = sizesLoading ? null : catalog;
  const [player, setPlayer] = useState(order?.player_id ?? kids[0]?.id ?? '');
  const [lines, setLines] = useState<FormLine[]>(order ? order.lines.map(l => ({ kit: l.kit, size: l.size ?? '', quantity: l.quantity })) : [{ kit: '', size: '', quantity: 1 }]);
  const [insc, setInsc] = useState(order?.inscription ?? '');
  const [num, setNum] = useState(order?.number ?? '');
  const [extra, setExtra] = useState<ExtraKid[]>([]); // дополнительные дети в одном заказе (только при создании)
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const previewRef = useRef<Preview | null>(null);
  const detailTrigger = useRef<{ target: Preview; button: HTMLButtonElement } | null>(null);
  const restoreDetailFocus = useRef<{ target: Preview; button: HTMLButtonElement } | null>(null);
  const formHeading = useRef<HTMLElement>(null);
  const retryFocus = useRef<HTMLButtonElement>(null);
  const lastChoices = useRef<{ kit: string; priceText: string }[]>([]);
  const [refreshingDetail, setRefreshingDetail] = useState(false);
  const reloadObserved = useRef(false);
  useEffect(() => {
    if (!refreshingDetail) return;
    if (sizesLoading || !catalog) reloadObserved.current = true;
    if (loadError || (reloadObserved.current && !sizesLoading && catalog)) {
      reloadObserved.current = false;
      setRefreshingDetail(false);
    }
  }, [refreshingDetail, sizesLoading, catalog, loadError]);
  const refreshDetail = () => {
    if (refreshingDetail || sizesLoading) return;
    reloadObserved.current = false;
    setRefreshingDetail(true);
    refresh();
  };
  const closeDetail = (target: Preview, restore = true) => {
    if (previewRef.current !== target) return;
    previewRef.current = null;
    const trigger = detailTrigger.current;
    detailTrigger.current = null;
    // Only an explicit close/apply issues a focus ticket. A stale passive effect
    // after opening cannot consume the trigger, and invalidation never restores focus.
    restoreDetailFocus.current = restore && trigger?.target === target ? trigger : null;
    setPreview(null);
  };
  useLayoutEffect(() => {
    if (preview || previewRef.current || !restoreDetailFocus.current) return;
    const { target, button } = restoreDetailFocus.current;
    const ls = target.owner === player ? lines : extra.find(x => x.player === target.owner)?.lines;
    if (!(order ? order.player_id === target.owner : kids.some(k => k.id === target.owner)) || !ls?.[target.index]) {
      restoreDetailFocus.current = null;
      return;
    }
    // Layout effects run after React has removed inert from the form. Consume the
    // ticket before focus to avoid a re-entrant focus event accidentally replaying it.
    const fallback = formHeading.current ?? retryFocus.current;
    const destination = button.isConnected && !button.disabled ? button : fallback;
    if (!destination) return; // loading may temporarily replace the form
    restoreDetailFocus.current = null;
    destination.focus({ preventScroll: true });
  }, [preview, catalog, sizesLoading, loadError, kids, order, player, lines, extra]);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const restoreReviewFocus = useRef(false);
  useEffect(() => {
    if (!reviewing && restoreReviewFocus.current) {
      restoreReviewFocus.current = false;
      reviewTrigger.current?.focus();
    }
  }, [reviewing]);
  const [err, setErr] = useState<string | null>(null);
  const busyRef = useRef(false);
  const req = useRef(newReq()); // ключ запроса: прежний до успеха или закрытия формы (повтор после сбоя не создает второй заказ)
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; previewRef.current = null; detailTrigger.current = null; restoreDetailFocus.current = null; }, []);


  const price = (kit: string) => order?.lines.find(l => l.kit === kit)?.unit_price ?? kits?.find(k => k.kit === kit)?.price ?? 0;
  const sumLines = (ls: FormLine[]) => ls.reduce((s, l) => s + (l.kit ? price(l.kit) * l.quantity : 0), 0);
  const total = sumLines(lines) + extra.reduce((s, x) => s + sumLines(x.lines), 0);
  const doneLines = (ls: FormLine[]) => ls.length > 0 && ls.every(l => l.kit && l.size && (order || (kits?.some(k => k.kit === l.kit) && sizes[l.kit]?.includes(l.size))));
  const complete = doneLines(lines) && extra.every(x => doneLines(x.lines));
  const used = [player, ...extra.map(x => x.player)];
  const nameOf = (id: string) => kids.find(k => k.id === id)?.name ?? '';
  const canAddKid = !order && extra.length + 1 < Math.min(kids.length, 10);
  // Только снятые с выбора черновики. Активные дети остаются единственным
  // источником для суммы, подтверждения и RPC. Удаление секции не сохраняет ее.
  const drafts = useRef(new Map<string, ExtraKid>());
  const takeDraft = (id: string): ExtraKid => {
    const saved = drafts.current.get(id);
    drafts.current.delete(id);
    return saved ?? { player: id, lines: [{ kit: '', size: '', quantity: 1 }], insc: '', num: '' };
  };
  const selectKid = (id: string, index?: number) => {
    if (order || busyRef.current || used.includes(id) || !kids.some(k => k.id === id)) return;
    const current = index === undefined ? { player, lines, insc, num } : extra[index];
    drafts.current.set(current.player, current);
    const next = takeDraft(id);
    if (index === undefined) {
      setPlayer(id);
      setLines(next.lines);
      setInsc(next.insc);
      setNum(next.num);
    } else {
      setExtra(xs => xs.map((x, i) => i === index ? next : x));
    }
  };
  const addKid = () => {
    const free = kids.find(k => !used.includes(k.id));
    if (!free || !canAddKid || busyRef.current) return;
    const next = takeDraft(free.id);
    setExtra(xs => [...xs, next]);
  };
  const patchKid = (i: number, patch: Partial<ExtraKid>) => setExtra(xs => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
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
        : extra.length
          ? await supabase.rpc('eq_parent_create_batch', { items: [{ player_id: player, lines: payload, inscription: insc, number: num }, ...extra.map(x => ({ player_id: x.player, lines: x.lines.map(l => ({ kit: l.kit, size: l.size, quantity: l.quantity })), inscription: x.insc, number: x.num }))], req: req.current })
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
    onDone(order ? tr('Заказ изменен') : extra.length ? tr('Заказы оформлены') : tr('Заказ оформлен'));
  };

  const activeLines = (owner: string) => owner === player ? lines : extra.find(x => x.player === owner)?.lines;
  const currentPreview = preview && (order ? order.player_id === preview.owner : kids.some(k => k.id === preview.owner)) &&
    activeLines(preview.owner)?.[preview.index] === preview.original ? preview : null;
  useEffect(() => {
    if (preview && !currentPreview) closeDetail(preview, false);
  }, [preview, currentPreview]);
  const applyDetail = (target: Preview, selection: ProductSelection) => {
    if (previewRef.current !== target || currentPreview !== target || busyRef.current || refreshingDetail || loadError || !kits ||
      target.kit !== selection.kit || !kits.some(k => k.kit === selection.kit) || !sizes[selection.kit]?.includes(selection.size) ||
      !Number.isInteger(selection.quantity) || selection.quantity < 1 || selection.quantity > 10) return;
    const patch = (ls: FormLine[]) => ls[target.index] === target.original
      ? ls.map((l, i) => i === target.index ? selection : l) : ls;
    if (target.owner === player) setLines(patch);
    else setExtra(xs => xs.map(x => x.player === target.owner ? { ...x, lines: patch(x.lines) } : x));
    closeDetail(target);
  };

  if (!currentPreview && (loadError || (!order && kits?.length === 0))) {
    return (
      <section className="ks-card" style={{ padding: 14, display: 'grid', gap: 8 }}>
        {loadError
          ? <div role="alert">{tr('Не удалось загрузить каталог экипировки.')}</div>
          : <b role="status">{tr('В каталоге экипировки пока нет товаров.')}</b>}
        <div className="ks-shop-actions">
          <button ref={retryFocus} type="button" className="ks-btn" onClick={refresh}>{tr('Повторить')}</button>
          <button type="button" className="ks-btn secondary" onClick={onClose}>{tr('Закрыть')}</button>
        </div>
      </section>
    );
  }
  if (!currentPreview && !kits) return <section className="ks-card" role="status" aria-label={tr('Загрузка')} style={{ padding: 14, minHeight: 220 }}><span className="ks-muted">{tr('Загрузка…')}</span></section>;

  const kidName = kids.find(k => k.id === player)?.name ?? '';
  // Same current/snapshot price as the line total; server still owns all financial calculations.
  const choices = kits ? kits.map(k => ({ kit: k.kit, priceText: money(price(k.kit)) })) : lastChoices.current;
  if (kits) lastChoices.current = choices; // preserve the inert trigger while the catalog is refreshing
  const renderLines = (owner: string, ls: FormLine[], upd: (f: (cur: FormLine[]) => FormLine[]) => void, pre: string) => ls.map((l, i) => {
    const list = sizes[l.kit] ?? [];
    // A newly refreshed catalog can invalidate an already drafted line: keep the user's
    // input visible, but never let an unavailable product or size reach review/submission.
    const invalidKit = !order && !!l.kit && !!kits && !kits.some(k => k.kit === l.kit);
    const invalidSize = !order && !invalidKit && !!l.kit && !!l.size && !!kits && !list.includes(l.size);
    const opts = l.size && !list.includes(l.size) ? [l.size, ...list] : list;
    const setL = (patch: Partial<FormLine>) => upd(cur => cur.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const pick = (kit: string) => {
      if (kit !== l.kit) setL({ kit, size: isOneSize(sizes[kit]) ? ONE_SIZE : '' });
    };
    const openDetail = (kit: string, trigger: HTMLButtonElement) => {
      if (busyRef.current || reviewing || previewRef.current || !kits?.some(k => k.kit === kit)) return;
      const next: Preview = { owner, index: i, original: l, kit };
      detailTrigger.current = { target: next, button: trigger };
      restoreDetailFocus.current = null;
      previewRef.current = next;
      setPreview(next);
    };
    return (
      <div key={owner + ':' + i} style={{ display: 'grid', gap: 6, minWidth: 0 }}>
        <ParentEquipmentCatalog productPhotos={productPhotos} kits={choices} sizes={sizes} value={l.kit} onPick={pick} onPreview={openDetail} label={tr('{pre}Позиция {x}', { pre, x: i + 1 })} initiallyOpen={!l.kit} />
        <label className="field">{tr('{pre}Позиция {x}', { pre, x: i + 1 })}
          <select aria-label={tr('{pre}Позиция {x}', { pre, x: i + 1 })} value={l.kit} onChange={e => pick(e.target.value)}>
            <option value="">{tr('Выберите')}</option>
            {choices.map(k => { const none = !(sizes[k.kit]?.length); return <option key={k.kit} value={k.kit} disabled={none && k.kit !== l.kit}>{tr(k.kit)}, {k.priceText}{none ? tr(' (размеры не заданы)') : ''}</option>; })}
          </select>
        </label>
        <div className="ks-pair">
          {isOneSize(list)
            ? <div className="field"><span>{tr('Размер')}</span><span className="ks-muted">{tr('Один размер для всех')}</span></div>
            : <label className="field">{tr('{pre}Размер {x}', { pre, x: i + 1 })}
              <select aria-label={tr('{pre}Размер {x}', { pre, x: i + 1 })} value={l.size} disabled={!l.kit} onChange={e => setL({ size: e.target.value })}>
                <option value="">{tr('Выберите')}</option>
                {opts.map(sz => <option key={sz} value={sz}>{sz}</option>)}
              </select>
            </label>}
          <label className="field">{tr('{pre}Количество {x}', { pre, x: i + 1 })}
            <select aria-label={tr('{pre}Количество {x}', { pre, x: i + 1 })} value={l.quantity} onChange={e => setL({ quantity: Number(e.target.value) })}>
              {Array.from({ length: 10 }, (_, n) => n + 1).map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
        {invalidKit && <div role="alert">{tr('Этой вещи нет в каталоге.')}</div>}
        {invalidSize && <div role="alert">{tr('Размер указан неверно: выберите размер из списка.')}</div>}
        <button type="button" className="ks-btn secondary" aria-label={tr('{pre}Убрать вещь {x}', { pre, x: i + 1 })} disabled={ls.length <= 1} onClick={() => upd(cur => cur.filter((_, j) => j !== i))}>{tr('Убрать')}</button>
      </div>
    );
  });

  return (
    <>
    <form className="ks-card" inert={reviewing || busy || !!currentPreview} aria-hidden={currentPreview ? true : undefined} aria-label={order ? tr('Изменить заказ') : tr('Новый заказ')} style={{ padding: 14, display: 'grid', gap: 10 }} onSubmit={e => {
      e.preventDefault();
      if (busyRef.current || !complete || reviewing || previewRef.current) return;
      if (order) void submit();
      else setReviewing(true);
    }}>
      <b ref={formHeading} tabIndex={-1}>{order ? tr('Изменить заказ') : tr('Новый заказ')}</b>
      {order ? <div className="ks-muted">{kidName}</div> : kids.length > 1
        ? <label className="field">{tr('Ребенок')}<select aria-label={tr('Ребенок')} value={player} onChange={e => selectKid(e.target.value)}>{kids.map(k => <option key={k.id} value={k.id} disabled={extra.some(x => x.player === k.id)}>{k.name}</option>)}</select></label>
        : <div className="ks-muted">{kidName}</div>}
      {extra.length > 0 && <b data-testid="first-kid">{kidName}</b>}
      {photoError&&<p className="muted" role="status">{tr('Не удалось загрузить фото товаров.')} <button type="button" className="ks-btn secondary" onClick={refreshPhotos}>{tr('Повторить загрузку фото')}</button></p>}
      {renderLines(player, lines, setLines, '')}
      <button type="button" className="ks-btn secondary" disabled={lines.length >= 20} onClick={() => setLines(ls => [...ls, { kit: '', size: '', quantity: 1 }])}>{tr('Добавить вещь')}</button>
      <label className="field">{tr('Надпись')}<input aria-label={tr('Надпись')} value={insc} maxLength={40} onChange={e => setInsc(e.target.value)} /></label>
      <label className="field">{tr('Номер')}<input aria-label={tr('Номер')} value={num} maxLength={40} onChange={e => setNum(e.target.value)} /></label>
      {extra.map((x, i) => {
        const pre = `${nameOf(x.player)}: `;
        return (
          <fieldset key={i} className="ks-card" style={{ padding: 10, display: 'grid', gap: 8, margin: 0 }}>
            <legend><b>{nameOf(x.player)}</b></legend>
            <label className="field">{tr('Ребенок {x}', { x: i + 2 })}
              <select aria-label={tr('Ребенок {x}', { x: i + 2 })} value={x.player} onChange={e => selectKid(e.target.value, i)}>
                {kids.map(k => <option key={k.id} value={k.id} disabled={k.id !== x.player && used.includes(k.id)}>{k.name}</option>)}
              </select>
            </label>
            {renderLines(x.player, x.lines, f => setExtra(xs => xs.map((y, j) => (j === i ? { ...y, lines: f(y.lines) } : y))), pre)}
            <button type="button" className="ks-btn secondary" disabled={x.lines.length >= 20} onClick={() => patchKid(i, { lines: [...x.lines, { kit: '', size: '', quantity: 1 }] })}>{tr('{pre}Добавить вещь', { pre })}</button>
            <label className="field">{tr('{pre}Надпись', { pre })}<input aria-label={tr('{pre}Надпись', { pre })} value={x.insc} maxLength={40} onChange={e => patchKid(i, { insc: e.target.value })} /></label>
            <label className="field">{tr('{pre}Номер', { pre })}<input aria-label={tr('{pre}Номер', { pre })} value={x.num} maxLength={40} onChange={e => patchKid(i, { num: e.target.value })} /></label>
            <button type="button" className="ks-btn secondary" aria-label={tr('Убрать ребенка {x}', { x: nameOf(x.player) })} onClick={() => setExtra(xs => xs.filter((_, j) => j !== i))}>{tr('Убрать ребенка')}</button>
          </fieldset>
        );
      })}
      {canAddKid && <button type="button" className="ks-btn secondary" onClick={addKid}>{tr('Добавить еще ребенка')}</button>}
      <div>{tr('По каталогу:')} <b>{money(total)}</b><div className="ks-muted">{tr('Скидку за комплект посчитает клуб.')}</div></div>
      {extra.length > 0 && !complete && <div role="status" className="ks-muted">{tr('Заполните вещи и размеры:')} {[{ id: player, ls: lines }, ...extra.map(x => ({ id: x.player, ls: x.lines }))].filter(k => !doneLines(k.ls)).map(k => nameOf(k.id)).join(', ')}.</div>}
      {err && <div role="alert">{err}</div>}
      <div className="ks-shop-actions">
        <button ref={reviewTrigger} type="submit" className="ks-btn" disabled={busy || !complete}>{order ? tr('Сохранить') : tr('Оформить заказ')}</button>
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={onClose}>{tr('Закрыть')}</button>
      </div>
    </form>
    {currentPreview && <ParentProductDetail
      key={currentPreview.owner + ':' + currentPreview.index + ':' + currentPreview.kit}
      kit={currentPreview.kit} childName={kids.filter(k => k.name === nameOf(currentPreview.owner)).length > 1
        ? nameOf(currentPreview.owner) + ' · ' + tr('Ребенок {x}', { x: used.indexOf(currentPreview.owner) + 1 })
        : nameOf(currentPreview.owner)}
      lineLabel={tr('Позиция {x}', { x: currentPreview.index + 1 })}
      unitPrice={kits && kits.some(k => k.kit === currentPreview.kit) ? money(price(currentPreview.kit)) : '—'}
      totalPrice={quantity => money(price(currentPreview.kit) * quantity)}
      available={!!kits?.some(k => k.kit === currentPreview.kit)}
      sizes={sizes[currentPreview.kit] ?? []} loading={refreshingDetail || !kits && !loadError} failed={loadError}
      photo={productPhotos?.get(currentPreview.kit)} photoFailed={photoError}
      initial={currentPreview.original}
      onRefresh={refreshDetail} onRefreshPhotos={refreshPhotos}
      onBack={() => closeDetail(currentPreview)}
      onPick={selection => applyDetail(currentPreview, selection)}
    />}
    {reviewing && (
      <ParentOrderReview
        productPhotos={productPhotos}
        childrenOrders={[{ player, lines, insc, num }, ...extra].map(x => ({ ...x, name: nameOf(x.player) }))}
        amountOf={l => money(price(l.kit) * l.quantity)}
        amountByOrder={ls => money(sumLines(ls))}
        total={money(total)}
        confirmDisabled={busy || !complete}
        onBack={() => {
          restoreReviewFocus.current = true;
          setReviewing(false);
        }}
        onConfirm={() => {
          setReviewing(false);
          void submit();
        }}
      />
    )}
    </>
  );
}
