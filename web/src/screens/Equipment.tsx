import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useGroupOrder } from '../lib/groupOrder';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, SearchInput, Segmented } from '../ui/components';
import { useNav, useNavState } from '../nav';
import { Failure, Loading } from './Message';
import EquipmentSewing, { SewingEntry } from './EquipmentSewing';
import { useConfirm } from '../ui/ConfirmSheet';
import { allKitsIssued, ORDER_STATUSES, isCancelled, issueStateLabel, kitIssued, orderDue, orderMatchesIssue, nextStatus, orderStatusLabel } from '../lib/equipment';
import { tr } from '../i18n';
import { Order, ORDER_COLS, gel, errText, knownNumbers } from './equipmentOrder';
import { Catalog, RequirementEditor, useCatalog } from './EquipmentCatalog';
import { NewOrder } from './EquipmentNewOrder';
import { useEquipmentExport } from './useEquipmentExport';
import { OrderView } from './EquipmentOrderView';
import { readReadyEquipment, type NumberHint } from '../lib/equipmentReady';
import { useClub } from '../lib/clubProfile';
import { equipmentLink } from '../lib/equipmentLink';
import { ERR_GENERIC, userError } from '../lib/userError';

const issueState = (o: Order) => issueStateLabel(o.equipment_order_lines, o.equipment_issues);

// Чего не хватает в заказе: позиции, размера, номера (для гетр и носков номер не нужен).
const missingOf = (o: Pick<Order, 'number' | 'equipment_order_lines'>): string[] => {
  const lines = o.equipment_order_lines, m: string[] = [];
  if (lines.length === 0) m.push(tr('позиции'));
  if (lines.some(l => !(l.size ?? '').trim())) m.push(tr('размер'));
  if (lines.length > 0 && !(o.number ?? '').trim() && lines.some(l => !/гетр|носк/i.test(l.kit))) m.push(tr('номер'));
  return m;
};

// Ссылка родителю на «Профиль → Экипировка» (docs/EQUIPMENT_LINK_ACCEPTANCE.md, Э6). Без бота в паспорте клуба ссылки нет.
function ParentLink() {
  const url = equipmentLink(useClub()?.botUsername);
  const [state, setState] = useState<'idle' | 'done' | 'error'>('idle');
  if (!url) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setState('done');
      setTimeout(() => setState('idle'), 1800);
    } catch {
      setState('error');
    }
  };
  return (
    <>
      <button type="button" className="ks-btn secondary" onClick={() => void copy()}>{state === 'done' ? tr('Ссылка скопирована') : tr('Скопировать ссылку для родителя')}</button>
      {state === 'error' && (
        <div role="alert" className="ks-muted" style={{ marginTop: 8, fontSize: 13 }}>
          {tr('Не удалось скопировать. Выделите ссылку вручную:')}
          <span style={{ display: 'block', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{url}</span>
        </div>
      )}
      <div style={{ height: 10 }} />
    </>
  );
}

type Tab = 'all' | 'unpaid' | 'noissue' | 'incomplete' | 'catalog' | 'text';

// Экипировка для администратора (миграция 0036): заказы, оплата, выдача, каталог.
export default function Equipment() {
  const { compareGroups, groupByGroupName } = useGroupOrder();
  // Каталог, требование к форме, новый заказ и заказ — записи стека; фильтры списка живут в записи списка (entry: 0)
  const nav = useNav();
  // Attention opens this existing section with its own transient list filters.
  // The ordinary Equipment root's persisted filters are not changed.
  const readyOnly = nav.root === 'more' && nav.entries[1]?.screen === 'section' &&
    nav.entries[1]?.params.id === 'equip' && nav.entries[1]?.ui['eq.origin'] === 'ready';
  const listEntry = readyOnly ? 1 : 0;
  const [tab, setTab] = useNavState<Tab>('eq.tab', 'all', { entry: listEntry, ...(readyOnly ? {} : { persist: { kind: 'enum', values: ['all', 'unpaid', 'noissue', 'incomplete'] } }) });
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [q, setQ] = useNavState('eq.q', '', { entry: listEntry }); // поиск на диск не пишем: в нем имена детей
  const [fGroup, setFGroup] = useNavState('eq.group', '', { entry: listEntry });
  const [fKit, setFKit] = useNavState('eq.kit', '', { entry: listEntry });
  const [fLoc, setFLoc] = useNavState('eq.loc', '', { entry: listEntry });
  const [fIssue, setFIssue] = useNavState<'' | 'yes' | 'no'>('eq.issue', '', { entry: listEntry, ...(readyOnly ? {} : { persist: { kind: 'enum', values: ['', 'yes', 'no'] } }) });
  const [fOrd, setFOrd] = useNavState<'' | 'no'>('eq.ord', '', { entry: listEntry, ...(readyOnly ? {} : { persist: { kind: 'enum', values: ['', 'no'] } }) });
  const [fStatus, setFStatus] = useNavState('eq.status', readyOnly ? 'ready' : '', { entry: listEntry });
  const [numberHints, setNumberHints] = useState<NumberHint[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    if (readyOnly) { setOrders(null); setNumberHints(null); }
    void (async () => {
      try {
        if (readyOnly) {
          const result = await readReadyEquipment(() => live);
          if (live && result) { setNumberHints(result.hints); setOrders(result.orders); }
          return;
        }
        const r = await supabase
          .from('equipment_orders')
          .select(`${ORDER_COLS}, players(full_name, groups(name))`)
          .order('ordered_on', { ascending: false, nullsFirst: false })
          .limit(500);
        if (!live) return;
        if (r.error) return setError(errText(r.error.message));
        setOrders(((r.data ?? []) as unknown as Order[]).map(o => ({ ...o, total: Number(o.total), paid: Number(o.paid) })));
      } catch (e) {
        if (live) {
          const text = userError(e, errText);
          setError(text === ERR_GENERIC ? tr('Не удалось выполнить действие. Попробуйте еще раз.') : text);
        }
      }
    })();
    return () => { live = false; };
  }, [reload, readyOnly]);

  const matches = useCallback((o: Order) => {
    const t = q.trim().toLowerCase();
    return (!t || (o.players?.full_name ?? '').toLowerCase().includes(t))
      && (tab === 'all' || !isCancelled(o)) // отмененные заказы видны только во «Все»
      && (tab === 'unpaid' ? orderDue(o) > 0 : tab === 'noissue' ? orderMatchesIssue(o.equipment_order_lines, o.equipment_issues, false, fKit) : tab === 'incomplete' ? missingOf(o).length > 0 : true)
      && (!fGroup || o.players?.groups?.name === fGroup)
      && (!fKit || o.equipment_order_lines.some(l => l.kit === fKit))
      && (!fLoc || (o.location ?? '') === fLoc)
      && (readyOnly ? o.status === 'ready' : !fStatus || o.status === fStatus)
      && (!fIssue || orderMatchesIssue(o.equipment_order_lines, o.equipment_issues, fIssue === 'yes', fKit));
  }, [q, tab, fGroup, fKit, fLoc, fIssue, fStatus, readyOnly]);
  // Для CSV: строка файла = вещь, поэтому состояние выдачи проверяется по самой вещи, а не по заказу.
  const lineOk = useCallback((o: { equipment_issues?: { kit: string }[] }, kit: string) => {
    const done = kitIssued(o.equipment_issues ?? [], kit);
    return (tab !== 'noissue' || !done) && (!fIssue || done === (fIssue === 'yes'));
  }, [tab, fIssue]);
  const shown = useMemo(() => (orders ?? []).filter(matches), [orders, matches]);
  const { kits: catalogKits } = useCatalog();
  const options = useMemo(() => {
    const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'ru'));
    return {
      groups: uniq((orders ?? []).map(o => o.players?.groups?.name)).sort(compareGroups),
      kits: uniq([...(orders ?? []).flatMap(o => o.equipment_order_lines.map(l => l.kit)), ...(catalogKits ?? []).map(k => k.kit)]),
      locs: uniq((orders ?? []).map(o => o.location)),
    };
  }, [orders, catalogKits, compareGroups]);
  const numbers = useMemo(() => knownNumbers(readyOnly ? numberHints ?? [] : orders ?? []), [readyOnly, numberHints, orders]);
  const sums = useMemo(() => {
    const live = shown.filter(o => !isCancelled(o)); // отмененные не входят ни в заказано, ни в долг
    const total = live.reduce((s, o) => s + o.total, 0), paid = live.reduce((s, o) => s + Math.min(o.paid, o.total), 0);
    return { players: new Set(shown.map(o => o.players?.full_name ?? o.id)).size, total, paid, debt: total - paid };
  }, [shown]);

  // Быстрая смена статуса из списка (docs/acceptance/eq-quick-status-2026-12-04.md): кнопка на строке и массовая смена по галочкам.
  // Правила шагов проверяет сервер (eq_set_order_status); здесь только показываем, у кого шаг возможен.
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [stepBusy, setStepBusy] = useState<string | null>(null); // id заказа или 'bulk'
  const [stepMsg, setStepMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { ask: askStep, dialog: stepDialog } = useConfirm();
  useEffect(() => { setPicked(new Set()); }, [q, tab, fGroup, fKit, fLoc, fIssue, fOrd, fStatus]);
  const stepOf = (o: Order) => (isCancelled(o) ? undefined : nextStatus(o.status));
  const needIssue = (o: Order) => stepOf(o) === 'issued' && !allKitsIssued(o.equipment_order_lines, o.equipment_issues);
  const canStep = (o: Order) => !!stepOf(o) && !needIssue(o);
  const pickedOrders = shown.filter(o => picked.has(o.id) && canStep(o));
  const setStatusLocal = (id: string, status: string) => setOrders(prev => prev && prev.map(x => (x.id === id ? { ...x, status } : x)));
  const stepOne = async (o: Order) => {
    const next = stepOf(o);
    if (!next || stepBusy) return;
    setStepBusy(o.id);
    setStepMsg(null);
    const r = await supabase.rpc('eq_set_order_status', { o: o.id, st: next });
    setStepBusy(null);
    if (r.error) return setStepMsg({ ok: false, text: tr('{x}: {x2}', { x: o.players?.full_name ?? tr('Заказ'), x2: errText(r.error.message) }) });
    setStatusLocal(o.id, next);
  };
  const stepMany = async () => {
    if (stepBusy || pickedOrders.length === 0) return;
    const plan = new Map<string, number>();
    pickedOrders.forEach(o => { const k = `${orderStatusLabel(o.status)} → ${orderStatusLabel(stepOf(o))}`; plan.set(k, (plan.get(k) ?? 0) + 1); });
    if (!(await askStep({
      title: tr('Перевести заказы на шаг вперед?'),
      lines: [...plan.entries()].map(([k, n]) => [k, String(n)] as [string, string]),
      note: tr('Каждый заказ переходит на один следующий шаг. Назад можно вернуть в карточке заказа.'),
      confirmLabel: tr('Перевести'),
    }))) return;
    setStepBusy('bulk');
    setStepMsg(null);
    let ok = 0;
    const failed: string[] = [];
    const left = new Set(picked);
    for (const o of pickedOrders) {
      const next = stepOf(o)!;
      const r = await supabase.rpc('eq_set_order_status', { o: o.id, st: next });
      if (r.error) failed.push(tr('{x}: {x2}', { x: o.players?.full_name ?? tr('Заказ'), x2: errText(r.error.message) }));
      else { ok++; left.delete(o.id); setStatusLocal(o.id, next); }
    }
    setStepBusy(null);
    setPicked(left);
    setStepMsg({ ok: failed.length === 0, text: tr('Переведено: {ok} из {length}.{x}', { ok, length: pickedOrders.length, x: failed.length ? tr(' Не удалось: {length}. {join}', { length: failed.length, join: failed.join('; ') }) : '' }) });
    setReload(n => n + 1);
  };

  const { exporting, exportCsv, exportMsg, notMode, notOrdered } = useEquipmentExport({
    reload, fOrd, fKit, q, fGroup, setError, matches, lineOk, compareGroups,
  });

  // после создания или удаления заказа закрываем только вложенные экраны раздела и остаемся на списке экипировки; прежний backToRoot уводил на «Еще» (24.11.2026)
  const done = () => {
    let k = 0;
    for (let i = nav.entries.length - 1; i > 0 && ['new', 'order', 'catalog', 'text'].includes(nav.entries[i].screen); i--) k++;
    for (let i = 0; i < k; i++) nav.back();
    setOrders(null);
    setReload(n => n + 1);
  };
  if (error) return <Failure title={tr('Не удалось загрузить заказы')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const screen = nav.top.screen;
  if (screen === 'new') return <NewOrder onBack={() => nav.back()} onDone={done} />;
  if (screen === 'sewing') return <EquipmentSewing onBack={() => nav.back()} />;
  if (screen === 'catalog') return <Catalog onBack={() => nav.back()} />;
  if (screen === 'text') return <RequirementEditor onBack={() => nav.back()} />;
  const open = screen === 'order' ? orders?.find(o => o.id === nav.top.params.id) : undefined;
  if (open) return <OrderView order={open} knownNumber={open.player_id ? numbers.get(open.player_id) : undefined} onBack={done} onChanged={d => {
      setOrders(prev => prev && prev.map(x => x.id === d.id ? { ...x, ...d, players: { ...(x.players ?? {}), ...(d.players ?? {}) } as Order['players'] } : x));
      if (readyOnly) setNumberHints(prev => prev && prev.map(x => x.id === d.id ? { id: d.id, player_id: d.player_id, number: d.number, ordered_on: d.ordered_on } : x));
    }} />;

  return (
    <main className="page">
      <h1>{tr('Экипировка')}</h1>
      {readyOnly ? <section className="ks-card" aria-label={tr('Экипировка готова к выдаче')}>
        <b>{tr('Готов к выдаче')}</b>
        {orders && <p role="status" className="ks-muted">{tr('Заказов к выдаче: {n}', { n: shown.length })}</p>}
      </section> : <>
      <Segmented mode="filter" label={tr('Раздел')} value={tab} onChange={v => (v === 'catalog' || v === 'text' ? nav.push(v) : setTab(v))} items={[{ value: 'all', label: tr('Все') }, { value: 'unpaid', label: tr('Не оплачены') }, { value: 'noissue', label: tr('Не выданы') }, { value: 'incomplete', label: tr('Неполные') }, { value: 'catalog', action: true, label: tr('Каталог') }, { value: 'text', action: true, label: tr('Текст') }]} />
      <div style={{ height: 10 }} />
      <button type="button" className="ks-btn" onClick={() => nav.push('new')}>{tr('Новый заказ')}</button>
      <div style={{ height: 10 }} />
      <ParentLink />
      <SewingEntry onOpen={() => nav.push('sewing')} />
      </>}
      <div style={{ height: 10 }} />
      <SearchInput label={tr('Найти игрока')} placeholder={tr('Фамилия или имя')} value={q} onChange={setQ} suggestions={q.trim().length >= 2 ? shown.slice(0, 8).map(o => o.players?.full_name ?? "") .filter(Boolean) : []} />
      <div className="ks-pair">
        <select className="ks-select" aria-label={tr('Группа')} value={fGroup} onChange={e => setFGroup(e.target.value)}><option value="">{tr('Все группы')}</option>{options.groups.map(g => <option key={g}>{g}</option>)}</select>
        <select className="ks-select" aria-label={tr('Товар')} value={fKit} onChange={e => setFKit(e.target.value)}><option value="">{tr('Все товары')}</option>{options.kits.map(k => <option key={k}>{k}</option>)}</select>
      </div>
      <div className="ks-pair">
        <select className="ks-select" aria-label={tr('Локация')} disabled={notMode} value={fLoc} onChange={e => setFLoc(e.target.value)}><option value="">{tr('Все локации')}</option>{options.locs.map(l => <option key={l}>{l}</option>)}</select>
        <select className="ks-select" aria-label={tr('Выдача')} disabled={notMode} value={fIssue} onChange={e => setFIssue(e.target.value as '' | 'yes' | 'no')}><option value="">{tr('Выдача: любая')}</option><option value="yes">{tr('Выдано')}</option><option value="no">{tr('Не выдано')}</option></select>
      </div>
      {!readyOnly && <div className="ks-pair">
        <select className="ks-select" aria-label={tr('Заказ')} disabled={!fKit} value={fKit ? fOrd : ''} onChange={e => setFOrd(e.target.value as '' | 'no')}><option value="">{tr('Заказ: любой')}</option><option value="no">{tr('Не заказан')}</option></select>
        <select className="ks-select" aria-label={tr('Статус')} disabled={notMode} value={fStatus} onChange={e => setFStatus(e.target.value)}><option value="">{tr('Статус: любой')}</option>{ORDER_STATUSES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}<option value="cancelled">{tr('Отменен')}</option></select>
      </div>}
      {!readyOnly && orders && !notMode && (
        <div className="ks-tiles" style={{ marginBottom: 12, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <div className="ks-tile"><b>{sums.players}</b>{tr('игроков в списке')}</div>
          <div className="ks-tile"><b>{gel(sums.total)}</b>{tr('заказано')}</div>
          <div className="ks-tile"><b>{gel(sums.paid)}</b>{tr('оплачено')}</div>
          <div className="ks-tile"><b style={{ color: sums.debt > 0 ? 'var(--ks-danger, #b3261e)' : undefined }}>{gel(sums.debt)}</b>{tr('долг')}</div>
        </div>
      )}
      {!readyOnly && <div className="ks-pair" style={{ marginBottom: 12 }}>
        <button type="button" className="ks-btn secondary" disabled={exporting || !orders} onClick={() => void exportCsv('file')}>{tr('Скачать CSV')}</button>
        <button type="button" className="ks-btn secondary" disabled={exporting || !orders} onClick={() => void exportCsv('copy')}>{tr('Скопировать')}</button>
      </div>}
      {!readyOnly && exportMsg && <div role="status" className={exportMsg.ok ? 'ks-muted' : 'ks-error'} style={{ marginBottom: 12, fontSize: 13 }}>{exportMsg.text}</div>}
      {!readyOnly && stepMsg && <div role={stepMsg.ok ? 'status' : 'alert'} className={stepMsg.ok ? 'ks-muted' : 'ks-error'} style={{ marginBottom: 12, fontSize: 13 }}>{stepMsg.text}</div>}
      {!readyOnly && pickedOrders.length > 0 && (
        <div className="ks-card" style={{ marginBottom: 12 }}>
          <div className="ks-line"><b>{tr('Выбрано: {pickedOrdersN}', { pickedOrdersN: pickedOrders.length })}</b><button type="button" className="ks-btn secondary" disabled={!!stepBusy} onClick={() => setPicked(new Set())}>{tr('Снять выбор')}</button></div>
          <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={!!stepBusy} onClick={() => void stepMany()}>{tr('Перевести на шаг вперед')}</button>
        </div>
      )}
      {!readyOnly && notMode ? (
        !notOrdered ? <Loading /> : notOrdered.length === 0 ? (
          <EmptyState icon="box" title={tr('Все заказали')} text={tr('Нет активных игроков без заказа: {fKit}.', { fKit })} />
        ) : (
          <>
            <div className="ks-tile" style={{ marginBottom: 12 }}><b>{notOrdered.length}</b>{tr('игроков без заказа: {fKit}', { fKit })}</div>
            {groupByGroupName(notOrdered, p => p.groups?.name ?? tr('Без группы')).map(([group, items]) => (
              <details className="ks-group" key={group} open={!!fGroup || !!q.trim()}>
                <summary><div className="ks-line"><b>{group}</b><span className="muted">{tr('{itemsN} игр.', { itemsN: items.length })}</span></div></summary>
                {items.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} sub={[tr('не заказано: {fKit}', { fKit })]} />)}
              </details>
            ))}
          </>
        )
      ) : !orders ? <Loading /> : shown.length === 0 ? (
        <EmptyState icon="box" title={tr('Заказов нет')} text={readyOnly ? tr('Измените фильтр или проверьте позже.') : tr('Измените фильтр или создайте заказ.')} />
      ) : (
        groupByGroupName(shown, o => o.players?.groups?.name ?? tr('Без группы')).map(([group, items]) => (
          <details className="ks-group" key={group} open={!!fGroup || !!q.trim()}>
            <summary><div className="ks-line"><b>{group}</b><span className="muted">{tr('{itemsN} заказ.', { itemsN: items.length })}</span></div></summary>
            {items.map(o => (
              <Fragment key={o.id}>
              <ListRow
                avatar={o.players?.full_name ?? '—'}
                title={o.players?.full_name ?? tr('Игрок')}
                sub={[[...new Set(o.equipment_order_lines.map(l => l.kit))].join(' + ') || tr('без позиций'), `${o.ordered_on ? fmtDate(o.ordered_on) : tr('без даты')} · ${orderStatusLabel(o.status)} · ${tr('выдано: {x}', { x: issueState(o) })}${missingOf(o).length ? tr(' · не заполнено: {join}{x}', { join: missingOf(o).join(', '), x: missingOf(o).includes(tr('номер')) && o.player_id && numbers.has(o.player_id) ? tr(' (номер {get} есть в другом заказе)', { get: numbers.get(o.player_id) }) : '' }) : ''}`]}
                end={isCancelled(o)
                  ? <Pill tone="neutral" dot>{o.paid > 0 ? tr('Отменен, оплачено {x}', { x: gel(o.paid) }) : tr('Отменен')}</Pill>
                  : <Pill tone={o.paid >= o.total ? 'success' : 'danger'} dot>{o.paid >= o.total ? tr('Оплачен') : tr('{paid} из {x}', { paid: o.paid, x: gel(o.total) })}</Pill>}
                onClick={() => nav.push('order', { id: o.id })}
              />
              {!readyOnly && (canStep(o) || needIssue(o)) && (
                <div className="ks-line" style={{ margin: '0 0 12px', padding: '0 4px' }}>
                  {canStep(o) ? (
                    <>
                      <label className="ks-check"><input type="checkbox" aria-label={tr('Выбрать: {x}', { x: o.players?.full_name ?? tr('заказ') })} checked={picked.has(o.id)} disabled={!!stepBusy} onChange={e => setPicked(prev => { const n = new Set(prev); if (e.target.checked) n.add(o.id); else n.delete(o.id); return n; })} /><span>{tr('Выбрать')}</span></label>
                      <button type="button" className="ks-btn secondary" disabled={!!stepBusy} onClick={() => void stepOne(o)}>{tr('Дальше: {x}', { x: orderStatusLabel(stepOf(o)) })}</button>
                    </>
                  ) : <span className="muted">{tr('Сначала отметьте выдачу всех вещей')}</span>}
                </div>
              )}
              </Fragment>
            ))}
          </details>
        ))
      )}
      {stepDialog}
    </main>
  );
}
