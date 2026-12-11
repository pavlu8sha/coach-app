import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { coachError, compareGroups, fmtDate, groupByGroupName, playerTeam, today, errMsg } from '../lib/coach';
import { seasonStart } from '../lib/seasonStats';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, SearchInput, Segmented, SwitchRow } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useDirtyGuard, useNav, useNavState } from '../nav';
import { Failure, Loading } from './Message';
import EquipmentSewing, { SewingEntry } from './EquipmentSewing';
import { useConfirm } from '../ui/ConfirmSheet';
import { settingNumberError, useClubSettings } from '../lib/clubSettings';
import { CSV_BOM, csvFileName, equipmentCsv, notOrderedCsv, notOrderedFileName, notOrderedPlayers, type RosterPlayer } from '../lib/equipmentExport';
import { initData } from '../lib/telegram';
import { allKitsIssued, EQUIPMENT_REQUIRED_KEY, ORDER_STATUSES, EQUIPMENT_REQUIRED_TEXT, isCancelled, issueStateLabel, kitIssued, lastStatusDate, orderDue, orderMatchesIssue, nextStatus, orderStatusLabel, prevStatus, type StatusEvent } from '../lib/equipment';

interface Line { id?: string; kit: string; size: string | null; quantity: number; unit_price?: number | string | null }
interface Order {
  id: string; player_id: string | null; ordered_on: string | null; total: number; paid: number; installment: boolean; number: string | null; inscription: string | null; location: string | null;
  status: string; cancel_reason?: string | null; cancelled_at?: string | null; equipment_order_status_history: StatusEvent[];
  players: { full_name: string; groups?: { name: string } | null } | null; equipment_order_lines: Line[]; equipment_issues: { kit: string; issued_on: string; issued_by: string | null }[];
}
const ORDER_COLS = 'id, player_id, ordered_on, total, paid, installment, number, inscription, location, status, cancel_reason, cancelled_at, equipment_order_status_history(status, changed_at, changed_by_name), equipment_order_lines(id, kit, size, quantity, unit_price), equipment_issues(kit, issued_on, issued_by)';
interface Pay { id: string; amount: number | string; paid_on: string; method: string | null; op: string; note: string | null; cancels: string | null }
interface Kit { kit: string; price: number }

// Ключ запроса для идемпотентных вызовов: UUID (сервер принимает только его).
const newReqKey = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.floor(Math.random() * 16); return (c === 'x' ? r : (r & 3) | 8).toString(16); });
const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ₾`;
const num = (s: string) => Number(s.replace(',', '.'));
const errText = (m: string) =>
  m.includes('request id reused') ? 'Этот заказ уже был отправлен с другим составом. Закройте форму и создайте заказ заново: прежний мог сохраниться.' : m.includes('bad quantity') ? 'Количество вещи: целое число от 1 до 10.' :
  m.includes('paid above total') ? 'Оплата больше суммы заказа.' : m.includes('paid below zero') ? 'Оплачено не может быть меньше нуля.' :
  m.includes('order has payments') ? 'По заказу есть записи об оплате (в том числе отмена оплаты или возврат): удалить его нельзя, его можно отменить.' : m.includes('order has issues') ? 'У заказа есть выданные вещи: сначала снимите выдачу.' : m.includes('item issued') ? 'Вещь уже выдана: сначала снимите выдачу (размер менять можно).' : m.includes('last line') ? 'Это последняя вещь в заказе: удалите весь заказ.' : m.includes('bad quantity') ? 'Количество от 1 до 10.' : m.includes('bad date') ? 'Дата не может быть в будущем.' : m.includes('kit not in catalog') ? 'Позиции нет в каталоге.' : m.includes('no items') ? 'Выберите хотя бы одну вещь.' : m.includes('bad amount') ? 'Сумма указана неверно.' :
  m.includes('use reversal or refund') ? 'Сумма должна быть больше нуля. Ошибочную оплату отменяет «Отменить оплату», деньги клиенту возвращает «Возврат».' : m.includes('already reversed') ? 'Эта оплата уже отменена.' : m.includes('not a payment') ? 'Отменить можно только оплату.' : m.includes('note required') ? 'Укажите причину.' : m.includes('refund above paid') ? 'Возврат больше оплаченной суммы.' : m.includes('request id reused') ? 'Эта отправка уже была с другими данными. Обновите экран и повторите.' :
  m.includes('order cancelled') ? 'Заказ отменен: менять его нельзя. Сначала восстановите заказ.' : m.includes('already cancelled') ? 'Заказ уже отменен.' : m.includes('not cancelled') ? 'Заказ не отменен.' : m.includes('reason required') ? 'Укажите причину отмены.' :
  m.includes('parent order') ? 'Заказ оформил родитель: удалить его нельзя, можно только отменить.' : m.includes('order has events') ? 'У заказа есть история (отмена, восстановление или правки): удалить его нельзя, его можно отменить.' :
  m.includes('bad transition') ? 'Статус можно менять только на один шаг вперед (назад — администратору).' : m.includes('bad status') ? 'Такого статуса нет.' : m.includes('not all issued') ? 'Статус «Выдан» можно поставить, только когда выданы все вещи заказа.' :
  m.includes('bad size list') ? 'Размеры указаны неверно: до 20 размеров, каждый не длиннее 12 знаков, без повторов.' :
  m.includes('bundle freeze not applied') ? 'Скидка на комплект еще не включена в базе (нужна заморозка прежних скидок, шаг 2c). Обратитесь к администратору.' : m.includes('preview changed') ? 'Данные заказов игрока изменились после расчета. Ничего не применено: нажмите кнопку еще раз, проверьте новые суммы и подтвердите.' : m.includes('confirm required') ? 'Нужно подтверждение: обновите экран и повторите.' : m.includes('discount fields are managed') ? 'Скидка на комплект считается системой: править ее вручную нельзя.' :
  m.includes('Could not find the function') || m.includes('equipment_issues') ? 'Модуль еще не установлен в базе (миграция 0036).' : coachError(m);
// Предпросмотр расчета скидки (eq_bundle_preview / eq_restore_preview): суммы заказов игрока до и после, переплата.
interface BundlePreview { fingerprint?: string; state?: string; changed?: boolean; overpaid?: number | string; orders?: { order_id: string; frozen?: boolean; total_before: number | string; total_after: number | string; paid?: number | string }[] }
const bundleAsk = (title: string, who: string, pv: BundlePreview, confirmLabel: string, intro?: string) => {
  const rows = (pv.orders ?? []).filter(x => !x.frozen && Number(x.total_before) !== Number(x.total_after));
  const over = Number(pv.overpaid ?? 0);
  const lines: [string, string][] = [['Игрок', who], ...rows.map((x, i): [string, string] => [`Заказ ${i + 1}`, `${gel(Number(x.total_before))} → ${gel(Number(x.total_after))}`])];
  const note = [intro, rows.length > 0 ? 'Суммы заказов изменятся по скидке на комплект.' : 'Суммы заказов не изменятся.', over > 0 ? `Переплата ${gel(over)} останется на заказе, платежи не меняются.` : ''].filter(Boolean).join(' ');
  return { title, lines, note, confirmLabel };
};
const issueState = (o: Order) => issueStateLabel(o.equipment_order_lines, o.equipment_issues);

// Чего не хватает в заказе: позиции, размера, номера (для гетр и носков номер не нужен).
const missingOf = (o: Pick<Order, 'number' | 'equipment_order_lines'>): string[] => {
  const lines = o.equipment_order_lines, m: string[] = [];
  if (lines.length === 0) m.push('позиции');
  if (lines.some(l => !(l.size ?? '').trim())) m.push('размер');
  if (lines.length > 0 && !(o.number ?? '').trim() && lines.some(l => !/гетр|носк/i.test(l.kit))) m.push('номер');
  return m;
};

// Номер игрока: берем из его самого свежего заказа, где номер указан.
// Номер уже у другого игрока той же возрастной группы («U10-A» и «U10-B» считаются одной группой U10)? Только подсказка: заказ это не блокирует (#339).
const family = (n: string | null | undefined) => (n ?? '').toLowerCase().replace(/-.*$/, '');
const normNumber = (n: string | null | undefined) => (n ?? '').replace(/\//g, ',').replace(/\s+/g, '');
function useNumberNote(playerId: string | undefined, number: string): string | null {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const t = number.trim();
    if (!playerId || !t) return setNote(null);
    let alive = true;
    const timer = setTimeout(() => {
      void (async () => {
        const g = await supabase.from('players').select('groups(name)').eq('id', playerId).maybeSingle();
        const mine = family((g.data as unknown as { groups?: { name: string } | null } | null)?.groups?.name);
        const groupName = (g.data as unknown as { groups?: { name: string } | null } | null)?.groups?.name ?? '';
        if (mine === '') return alive && setNote(null);
        const o = await supabase.from('equipment_orders').select('player_id, number, players(full_name, groups(name))').ilike('number', `%${t}%`).neq('player_id', playerId).limit(200);
        type Who = { players: { full_name: string; groups: { name: string } | null } | null; number: string | null };
        const who = [...new Set(((o.data ?? []) as unknown as Who[])
          .filter(x => x.players && normNumber(x.number) === normNumber(t) && family(x.players.groups?.name) === mine)
          .map(x => `${x.players!.full_name} (${x.players!.groups?.name})`))].slice(0, 3);
        if (alive) setNote(who.length ? `Номер ${t} уже есть в группе ${groupName}: ${who.join(', ')}.` : null);
      })();
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [playerId, number]);
  return note;
}

const knownNumbers = (orders: Pick<Order, 'player_id' | 'number' | 'ordered_on'>[]) => {
  const m = new Map<string, string>();
  [...orders].sort((a, b) => (b.ordered_on ?? '').localeCompare(a.ordered_on ?? '')).forEach(o => {
    const n = (o.number ?? '').trim();
    if (o.player_id && n && !m.has(o.player_id)) m.set(o.player_id, n);
  });
  return m;
};

interface JerseyRow { jersey_number: number | null; jersey_team: string | null; jersey_season_start: string | null }

type Tab = 'all' | 'unpaid' | 'noissue' | 'incomplete' | 'catalog' | 'text';

// Экипировка для администратора (миграция 0036): заказы, оплата, выдача, каталог.
export default function Equipment() {
  // Каталог, требование к форме, новый заказ и заказ — записи стека; фильтры списка живут в записи списка (entry: 0)
  const nav = useNav();
  const [tab, setTab] = useNavState<Tab>('eq.tab', 'all', { entry: 0, persist: { kind: 'enum', values: ['all', 'unpaid', 'noissue', 'incomplete'] } });
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [q, setQ] = useNavState('eq.q', '', { entry: 0 }); // поиск на диск не пишем: в нем имена детей
  const [fGroup, setFGroup] = useNavState('eq.group', '', { entry: 0 });
  const [fKit, setFKit] = useNavState('eq.kit', '', { entry: 0 });
  const [fLoc, setFLoc] = useNavState('eq.loc', '', { entry: 0 });
  const [fIssue, setFIssue] = useNavState<'' | 'yes' | 'no'>('eq.issue', '', { entry: 0, persist: { kind: 'enum', values: ['', 'yes', 'no'] } });
  const [fOrd, setFOrd] = useNavState<'' | 'no'>('eq.ord', '', { entry: 0, persist: { kind: 'enum', values: ['', 'no'] } });
  const [fStatus, setFStatus] = useNavState('eq.status', '', { entry: 0 });
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void (async () => {
      const r = await supabase
        .from('equipment_orders')
        .select(`${ORDER_COLS}, players(full_name, groups(name))`)
        .order('ordered_on', { ascending: false, nullsFirst: false })
        .limit(500);
      if (r.error) return setError(errText(r.error.message));
      setOrders(((r.data ?? []) as unknown as Order[]).map(o => ({ ...o, total: Number(o.total), paid: Number(o.paid) })));
    })();
  }, [reload]);

  const matches = useCallback((o: Order) => {
    const t = q.trim().toLowerCase();
    return (!t || (o.players?.full_name ?? '').toLowerCase().includes(t))
      && (tab === 'all' || !isCancelled(o)) // отмененные заказы видны только во «Все»
      && (tab === 'unpaid' ? orderDue(o) > 0 : tab === 'noissue' ? orderMatchesIssue(o.equipment_order_lines, o.equipment_issues, false, fKit) : tab === 'incomplete' ? missingOf(o).length > 0 : true)
      && (!fGroup || o.players?.groups?.name === fGroup)
      && (!fKit || o.equipment_order_lines.some(l => l.kit === fKit))
      && (!fLoc || (o.location ?? '') === fLoc)
      && (!fStatus || o.status === fStatus)
      && (!fIssue || orderMatchesIssue(o.equipment_order_lines, o.equipment_issues, fIssue === 'yes', fKit));
  }, [q, tab, fGroup, fKit, fLoc, fIssue, fStatus]);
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
  }, [orders, catalogKits]);
  const numbers = useMemo(() => knownNumbers(orders ?? []), [orders]);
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
    if (r.error) return setStepMsg({ ok: false, text: `${o.players?.full_name ?? 'Заказ'}: ${errText(r.error.message)}` });
    setStatusLocal(o.id, next);
  };
  const stepMany = async () => {
    if (stepBusy || pickedOrders.length === 0) return;
    const plan = new Map<string, number>();
    pickedOrders.forEach(o => { const k = `${orderStatusLabel(o.status)} → ${orderStatusLabel(stepOf(o))}`; plan.set(k, (plan.get(k) ?? 0) + 1); });
    if (!(await askStep({
      title: 'Перевести заказы на шаг вперед?',
      lines: [...plan.entries()].map(([k, n]) => [k, String(n)] as [string, string]),
      note: 'Каждый заказ переходит на один следующий шаг. Назад можно вернуть в карточке заказа.',
      confirmLabel: 'Перевести',
    }))) return;
    setStepBusy('bulk');
    setStepMsg(null);
    let ok = 0;
    const failed: string[] = [];
    const left = new Set(picked);
    for (const o of pickedOrders) {
      const next = stepOf(o)!;
      const r = await supabase.rpc('eq_set_order_status', { o: o.id, st: next });
      if (r.error) failed.push(`${o.players?.full_name ?? 'Заказ'}: ${errText(r.error.message)}`);
      else { ok++; left.delete(o.id); setStatusLocal(o.id, next); }
    }
    setStepBusy(null);
    setPicked(left);
    setStepMsg({ ok: failed.length === 0, text: `Переведено: ${ok} из ${pickedOrders.length}.${failed.length ? ` Не удалось: ${failed.length}. ${failed.join('; ')}` : ''}` });
    setReload(n => n + 1);
  };

  // Выгрузка в CSV (docs/acceptance/eq-export-csv-2026-11-09.md): все заказы клуба (экран держит только последние 500)
  // с теми же фильтрами, что на экране; файл и копирование (в Mini App скачивание может быть закрыто).
  // Загруженные заказы запоминаются до следующего обновления списка: повторное нажатие не ждет сети
  // (копирование в буфер сразу после долгого запроса некоторые браузеры отклоняют, тогда хватит нажать еще раз).
  const [exporting, setExporting] = useState(false);
  // Режим «Не заказан» (docs/acceptance/eq-not-ordered-filter-2026-11-13.md): от активных игроков, заказы берем все, не 500 экрана.
  const notMode = fOrd === 'no' && !!fKit;
  const [roster, setRoster] = useState<RosterPlayer[] | null>(null);
  const [rosterOrders, setRosterOrders] = useState<Order[] | null>(null);
  useEffect(() => {
    if (!notMode) return;
    let alive = true;
    void (async () => {
      setRoster(null); setRosterOrders(null);
      const ps: RosterPlayer[] = [];
      for (let from = 0; ; from += 1000) {
        const r = await supabase.from('players').select('id, full_name, status, groups(name)').eq('status', 'active').order('full_name').order('id').range(from, from + 999);
        if (r.error) { if (alive) setError(errText(r.error.message)); return; }
        const page = (r.data ?? []) as unknown as RosterPlayer[];
        ps.push(...page);
        if (page.length < 1000) break;
      }
      const all = await loadAll();
      if (!alive || !all) return;
      setRoster(ps); setRosterOrders(all);
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notMode, reload]);
  const notOrdered = useMemo(() => (notMode && roster && rosterOrders ? notOrderedPlayers(roster, rosterOrders, fKit, q, fGroup) : null), [notMode, roster, rosterOrders, fKit, q, fGroup]);
  const allOrders = useRef<Order[] | null>(null);
  useEffect(() => { allOrders.current = null; }, [reload]);
  const loadAll = async (): Promise<Order[] | null> => {
    if (allOrders.current) return allOrders.current;
    const rows: Order[] = [];
    for (let from = 0; ; from += 1000) {
      const r = await supabase
        .from('equipment_orders')
        .select(`${ORDER_COLS}, players(full_name, groups(name))`)
        .order('ordered_on', { ascending: false, nullsFirst: false })
        .order('id') // устойчивый порядок между страницами
        .range(from, from + 999);
      if (r.error) { setExportMsg({ ok: false, text: errText(r.error.message) }); return null; }
      const page = (r.data ?? []) as unknown as Order[];
      rows.push(...page.map(o => ({ ...o, total: Number(o.total), paid: Number(o.paid) })));
      if (page.length < 1000) break;
    }
    return (allOrders.current = rows);
  };
  const exportCsv = async (kind: 'file' | 'copy') => {
    setExporting(true);
    setExportMsg(null);
    try {
      const all = await loadAll();
      if (!all) return;
      if (notMode && !notOrdered) return setExportMsg({ ok: false, text: 'Список игроков еще загружается: нажмите еще раз через секунду.' });
      const csv = notMode ? notOrderedCsv(notOrdered ?? []) : equipmentCsv(all.filter(o => !isCancelled(o) && matches(o)), fKit, lineOk); // отмененные в выгрузку не попадают
      const fileName = notMode ? notOrderedFileName(today()) : csvFileName(today());
      if (!csv) return setExportMsg({ ok: false, text: notMode ? 'Нет игроков по выбранным фильтрам.' : 'Нет заказов по выбранным фильтрам.' });
      if (kind === 'copy') {
        try {
          await navigator.clipboard.writeText(csv.replace(CSV_BOM, ''));
          setExportMsg({ ok: true, text: 'Список скопирован.' });
        } catch {
          setExportMsg({ ok: false, text: 'Не удалось скопировать список. Нажмите «Скопировать» еще раз.' });
        }
        return;
      }
      if (initData()) {
        // В Mini App переход по blob-ссылке уводит окно со страницы приложения (и ломает «Назад»): отдаем файл через системное меню «Поделиться».
        const file = new File([csv], fileName, { type: 'text/csv' });
        if (typeof navigator.canShare !== 'function' || typeof navigator.share !== 'function' || !navigator.canShare({ files: [file] })) {
          return setExportMsg({ ok: false, text: 'В Telegram файл скачать нельзя: нажмите «Скопировать» и вставьте список в таблицу или откройте приложение в браузере.' });
        }
        try {
          await navigator.share({ files: [file] });
          setExportMsg({ ok: true, text: 'Файл передан в меню «Поделиться».' });
        } catch (e) {
          if ((e as { name?: string }).name !== 'AbortError') setExportMsg({ ok: false, text: 'Не удалось открыть меню «Поделиться»: нажмите «Скачать CSV» еще раз или «Скопировать».' });
        }
        return;
      }
      try {
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        setExportMsg({ ok: true, text: 'Файл сохранен. Если не открылся, нажмите «Скопировать».' });
      } catch {
        setExportMsg({ ok: false, text: 'Не удалось сохранить файл: нажмите «Скопировать».' });
      }
    } catch {
      setExportMsg({ ok: false, text: 'Не удалось загрузить заказы для выгрузки.' });
    } finally {
      setExporting(false);
    }
  };

  // после создания или удаления заказа закрываем только вложенные экраны раздела и остаемся на списке экипировки; прежний backToRoot уводил на «Еще» (24.11.2026)
  const done = () => {
    let k = 0;
    for (let i = nav.entries.length - 1; i > 0 && ['new', 'order', 'catalog', 'text'].includes(nav.entries[i].screen); i--) k++;
    for (let i = 0; i < k; i++) nav.back();
    setOrders(null);
    setReload(n => n + 1);
  };
  if (error) return <Failure title="Не удалось загрузить заказы" text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const screen = nav.top.screen;
  if (screen === 'new') return <NewOrder onBack={() => nav.back()} onDone={done} />;
  if (screen === 'sewing') return <EquipmentSewing onBack={() => nav.back()} />;
  if (screen === 'catalog') return <Catalog onBack={() => nav.back()} />;
  if (screen === 'text') return <RequirementEditor onBack={() => nav.back()} />;
  const open = screen === 'order' ? orders?.find(o => o.id === nav.top.params.id) : undefined;
  if (open) return <OrderView order={open} knownNumber={open.player_id ? numbers.get(open.player_id) : undefined} onBack={done} onChanged={d => setOrders(prev => prev && prev.map(x => x.id === d.id ? { ...x, ...d, players: { ...(x.players ?? {}), ...(d.players ?? {}) } as Order['players'] } : x))} />;

  return (
    <main className="page">
      <h1>Экипировка</h1>
      <Segmented label="Раздел" value={tab} onChange={v => (v === 'catalog' || v === 'text' ? nav.push(v) : setTab(v))} items={[{ value: 'all', label: 'Все' }, { value: 'unpaid', label: 'Не оплачены' }, { value: 'noissue', label: 'Не выданы' }, { value: 'incomplete', label: 'Неполные' }, { value: 'catalog', label: 'Каталог' }, { value: 'text', label: 'Текст' }]} />
      <div style={{ height: 10 }} />
      <button type="button" className="ks-btn" onClick={() => nav.push('new')}>Новый заказ</button>
      <div style={{ height: 10 }} />
      <SewingEntry onOpen={() => nav.push('sewing')} />
      <div style={{ height: 10 }} />
      <SearchInput label="Найти игрока" placeholder="Фамилия или имя" value={q} onChange={setQ} suggestions={q.trim().length >= 2 ? shown.slice(0, 8).map(o => o.players?.full_name ?? "") .filter(Boolean) : []} />
      <div className="ks-pair">
        <select className="ks-select" aria-label="Группа" value={fGroup} onChange={e => setFGroup(e.target.value)}><option value="">Все группы</option>{options.groups.map(g => <option key={g}>{g}</option>)}</select>
        <select className="ks-select" aria-label="Товар" value={fKit} onChange={e => setFKit(e.target.value)}><option value="">Все товары</option>{options.kits.map(k => <option key={k}>{k}</option>)}</select>
      </div>
      <div className="ks-pair">
        <select className="ks-select" aria-label="Локация" disabled={notMode} value={fLoc} onChange={e => setFLoc(e.target.value)}><option value="">Все локации</option>{options.locs.map(l => <option key={l}>{l}</option>)}</select>
        <select className="ks-select" aria-label="Выдача" disabled={notMode} value={fIssue} onChange={e => setFIssue(e.target.value as '' | 'yes' | 'no')}><option value="">Выдача: любая</option><option value="yes">Выдано</option><option value="no">Не выдано</option></select>
      </div>
      <div className="ks-pair">
        <select className="ks-select" aria-label="Заказ" disabled={!fKit} value={fKit ? fOrd : ''} onChange={e => setFOrd(e.target.value as '' | 'no')}><option value="">Заказ: любой</option><option value="no">Не заказан</option></select>
        <select className="ks-select" aria-label="Статус" disabled={notMode} value={fStatus} onChange={e => setFStatus(e.target.value)}><option value="">Статус: любой</option>{ORDER_STATUSES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}<option value="cancelled">Отменен</option></select>
      </div>
      {orders && !notMode && (
        <div className="ks-tiles" style={{ marginBottom: 12, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <div className="ks-tile"><b>{sums.players}</b>игроков в списке</div>
          <div className="ks-tile"><b>{gel(sums.total)}</b>заказано</div>
          <div className="ks-tile"><b>{gel(sums.paid)}</b>оплачено</div>
          <div className="ks-tile"><b style={{ color: sums.debt > 0 ? 'var(--ks-danger, #b3261e)' : undefined }}>{gel(sums.debt)}</b>долг</div>
        </div>
      )}
      <div className="ks-pair" style={{ marginBottom: 12 }}>
        <button type="button" className="ks-btn secondary" disabled={exporting || !orders} onClick={() => void exportCsv('file')}>Скачать CSV</button>
        <button type="button" className="ks-btn secondary" disabled={exporting || !orders} onClick={() => void exportCsv('copy')}>Скопировать</button>
      </div>
      {exportMsg && <div role="status" className={exportMsg.ok ? 'ks-muted' : 'ks-error'} style={{ marginBottom: 12, fontSize: 13 }}>{exportMsg.text}</div>}
      {stepMsg && <div role={stepMsg.ok ? 'status' : 'alert'} className={stepMsg.ok ? 'ks-muted' : 'ks-error'} style={{ marginBottom: 12, fontSize: 13 }}>{stepMsg.text}</div>}
      {pickedOrders.length > 0 && (
        <div className="ks-card" style={{ marginBottom: 12 }}>
          <div className="ks-line"><b>Выбрано: {pickedOrders.length}</b><button type="button" className="ks-btn secondary" disabled={!!stepBusy} onClick={() => setPicked(new Set())}>Снять выбор</button></div>
          <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={!!stepBusy} onClick={() => void stepMany()}>Перевести на шаг вперед</button>
        </div>
      )}
      {notMode ? (
        !notOrdered ? <Loading /> : notOrdered.length === 0 ? (
          <EmptyState icon="box" title="Все заказали" text={`Нет активных игроков без заказа: ${fKit}.`} />
        ) : (
          <>
            <div className="ks-tile" style={{ marginBottom: 12 }}><b>{notOrdered.length}</b>игроков без заказа: {fKit}</div>
            {groupByGroupName(notOrdered, p => p.groups?.name ?? 'Без группы').map(([group, items]) => (
              <details className="ks-group" key={group} open={!!fGroup || !!q.trim()}>
                <summary><div className="ks-line"><b>{group}</b><span className="muted">{items.length} игр.</span></div></summary>
                {items.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} sub={[`не заказано: ${fKit}`]} />)}
              </details>
            ))}
          </>
        )
      ) : !orders ? <Loading /> : shown.length === 0 ? (
        <EmptyState icon="box" title="Заказов нет" text="Измените фильтр или создайте заказ." />
      ) : (
        groupByGroupName(shown, o => o.players?.groups?.name ?? 'Без группы').map(([group, items]) => (
          <details className="ks-group" key={group} open={!!fGroup || !!q.trim()}>
            <summary><div className="ks-line"><b>{group}</b><span className="muted">{items.length} заказ.</span></div></summary>
            {items.map(o => (
              <Fragment key={o.id}>
              <ListRow
                avatar={o.players?.full_name ?? '—'}
                title={o.players?.full_name ?? 'Игрок'}
                sub={[[...new Set(o.equipment_order_lines.map(l => l.kit))].join(' + ') || 'без позиций', `${o.ordered_on ? fmtDate(o.ordered_on) : 'без даты'} · ${orderStatusLabel(o.status)} · выдано: ${issueState(o)}${missingOf(o).length ? ` · не заполнено: ${missingOf(o).join(', ')}${missingOf(o).includes('номер') && o.player_id && numbers.has(o.player_id) ? ` (номер ${numbers.get(o.player_id)} есть в другом заказе)` : ''}` : ''}`]}
                end={isCancelled(o)
                  ? <Pill tone="neutral" dot>{o.paid > 0 ? `Отменен, оплачено ${gel(o.paid)}` : 'Отменен'}</Pill>
                  : <Pill tone={o.paid >= o.total ? 'success' : 'danger'} dot>{o.paid >= o.total ? 'Оплачен' : `${o.paid} из ${gel(o.total)}`}</Pill>}
                onClick={() => nav.push('order', { id: o.id })}
              />
              {(canStep(o) || needIssue(o)) && (
                <div className="ks-line" style={{ margin: '0 0 12px', padding: '0 4px' }}>
                  {canStep(o) ? (
                    <>
                      <label className="ks-check"><input type="checkbox" aria-label={`Выбрать: ${o.players?.full_name ?? 'заказ'}`} checked={picked.has(o.id)} disabled={!!stepBusy} onChange={e => setPicked(prev => { const n = new Set(prev); if (e.target.checked) n.add(o.id); else n.delete(o.id); return n; })} /><span>Выбрать</span></label>
                      <button type="button" className="ks-btn secondary" disabled={!!stepBusy} onClick={() => void stepOne(o)}>Дальше: {orderStatusLabel(stepOf(o))}</button>
                    </>
                  ) : <span className="muted">Сначала отметьте выдачу всех вещей</span>}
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

function useCatalog() {
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    void supabase.from('equipment_catalog').select('kit, price, valid_from').lte('valid_from', today()).order('valid_from', { ascending: false }).then(r => {
      const seen = new Map<string, Kit>();
      ((r.data ?? []) as { kit: string; price: number }[]).forEach(k => { if (!seen.has(k.kit)) seen.set(k.kit, { kit: k.kit, price: Number(k.price) }); });
      setKits([...seen.values()].sort((a, b) => a.kit.localeCompare(b.kit, 'ru')));
    });
  }, [reload]);
  return { kits, refresh: () => setReload(n => n + 1) };
}

function Catalog({ onBack }: { onBack: () => void }) {
  const { kits, refresh } = useCatalog();
  const [kit, setKit] = useState('');
  const [price, setPrice] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Размеры позиций (#652): список по каждой вещи; «Единый» у вещи без размера (шапка).
  const [sizesBy, setSizesBy] = useState<Record<string, string[]>>({});
  const [sizesText, setSizesText] = useState('');
  const [sizesMsg, setSizesMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sizesReload, setSizesReload] = useState(0);
  // Пока размеры не загружены (или загрузка не удалась), редактировать их нельзя: пустое поле не должно стереть настроенный список.
  const [sizesState, setSizesState] = useState<'loading' | 'ok' | 'error'>('loading');
  useEffect(() => {
    let live = true;
    void Promise.resolve(supabase.rpc('eq_kit_sizes')).then((r: any) => {
      if (!live) return;
      if (!r || r.error) { setSizesState('error'); return; }
      const by: Record<string, string[]> = {};
      ((r.data ?? []) as { kit: string; size: string }[]).forEach(x => { (by[x.kit] ??= []).push(x.size); });
      setSizesBy(by);
      setSizesState('ok');
    }).catch(() => { if (live) setSizesState('error'); });
    return () => { live = false; };
  }, [sizesReload]);
  const sizesReady = sizesState === 'ok';
  const pickKit = (k: Kit) => { if (!sizesReady) { setKit(k.kit); setPrice(String(k.price)); return; } setKit(k.kit); setPrice(String(k.price)); setSizesText((sizesBy[k.kit] ?? []).join(', ')); setSizesMsg(null); };
  const parsedSizes = sizesText.split(/[,;/\n]+/).map(x => x.trim()).filter(Boolean).filter((x, i, a) => a.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i);
  const inCatalog = sizesReady && !!kits?.some(k => k.kit === kit.trim());
  const saveSizes = async () => {
    setBusy(true);
    const r = await supabase.rpc('eq_sizes_save', { k: kit.trim(), sizes: parsedSizes });
    setBusy(false);
    if (r.error) return setSizesMsg({ ok: false, text: errText(r.error.message) });
    setSizesMsg({ ok: true, text: parsedSizes.length ? 'Размеры сохранены. Родитель увидит их при заказе.' : 'Размеры убраны: родитель эту вещь заказать не сможет, пока их нет.' });
    setSizesReload(n => n + 1);
  };
  const save = async () => {
    setBusy(true);
    const r = await supabase.rpc('eq_catalog_save', { k: kit, pr: num(price), d: today() });
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: errText(r.error.message) });
    setMsg({ ok: true, text: 'Сохранено. Старые заказы остаются по прежней цене.' });
    setKit('');
    setPrice('');
    refresh();
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>Каталог</h1>
      {!kits ? <Loading /> : kits.map(k => <ListRow key={k.kit} title={k.kit} sub={sizesReady ? [sizesBy[k.kit]?.length ? `Размеры: ${sizesBy[k.kit].join(', ')}` : 'Размеры не заданы'] : undefined} end={<b>{gel(k.price)}</b>} onClick={() => pickKit(k)} />)}
      <h3>Позиция и цена</h3>
      <p className="muted">Выберите позицию выше, чтобы изменить цену, или введите новое название. Новая цена действует с сегодняшнего дня.</p>
      <label className="field">Название<input value={kit} maxLength={80} onChange={e => setKit(e.target.value)} /></label>
      <label className="field">Цена, ₾<input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></label>
      {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
      <button type="button" className="ks-btn" disabled={busy || !kit.trim() || price.trim() === '' || Number.isNaN(num(price))} onClick={() => void save()}>Сохранить</button>
      <h3>Размеры</h3>
      <p className="muted">Выберите позицию выше и перечислите размеры через запятую (например: 28-30, 31-33, 34-36). Для вещи без размера (шапка) напишите: Единый, родитель выберет ее без размера. Без размеров вещь родитель заказать не сможет.</p>
      <label className="field">Размеры<input aria-label="Размеры позиции" value={sizesText} disabled={!inCatalog} onChange={e => setSizesText(e.target.value)} /></label>
      {sizesState === 'loading' && <p className="muted">Загружаю размеры…</p>}
      {sizesState === 'error' && <p className="error">Не удалось загрузить размеры, поэтому менять их сейчас нельзя. <button type="button" className="ks-btn secondary" onClick={() => { setSizesState('loading'); setSizesReload(n => n + 1); }}>Повторить</button></p>}
      {sizesReady && kit.trim() && !kits?.some(k => k.kit === kit.trim()) && <p className="muted">Сначала сохраните позицию с ценой, потом задайте размеры.</p>}
      {sizesMsg && <p className={sizesMsg.ok ? 'muted' : 'error'}>{sizesMsg.text}</p>}
      <button type="button" className="ks-btn secondary" disabled={busy || !inCatalog} onClick={() => void saveSizes()}>Сохранить размеры</button>
    </main>
  );
}

// Требование к тренировочной форме (#240): текст в club_settings, его видит родитель; правит администратор.
function RequirementEditor({ onBack }: { onBack: () => void }) {
  const [clubId, setClubId] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void (async () => {
      const c = await supabase.from('clubs').select('id').limit(1);
      if (c.error) return setError(errMsg(c.error));
      const cid = ((c.data ?? []) as { id: string }[])[0]?.id ?? null;
      if (!cid) return setError('Клуб не найден');
      setClubId(cid);
      const r = await supabase.from('club_settings').select('value').eq('club_id', cid).eq('key', EQUIPMENT_REQUIRED_KEY).eq('scope', '').maybeSingle();
      if (r.error) return setError(errMsg(r.error));
      setText(((r.data as { value: string } | null)?.value ?? '').trim() || EQUIPMENT_REQUIRED_TEXT);
    })();
  }, []);
  const save = async () => {
    if (!clubId || text === null) return;
    setBusy(true);
    setMsg(null);
    const r = await supabase.from('club_settings').upsert({ club_id: clubId, key: EQUIPMENT_REQUIRED_KEY, scope: '', value: text.trim(), updated_at: today() }, { onConflict: 'club_id,key,scope' });
    setBusy(false);
    setMsg(r.error ? { ok: false, text: 'Не удалось сохранить текст.' } : { ok: true, text: 'Текст сохранен. Родители увидят его сразу.' });
  };
  if (error) return <Failure title="Не удалось загрузить текст" text={error} onRetry={() => { setError(null); onBack(); }} />;
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>Требование к форме</h1>
      <p className="muted">Этот текст видят родители в экипировке. Пишите только утвержденные условия: сроки, состав и цены без согласования не добавляйте.</p>
      {text === null ? <Loading /> : (
        <>
          <ExpandableTextarea label="Требование к форме" rows={6} maxLength={1000} value={text} onChange={setText} />
          {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
          <button type="button" className="ks-btn" disabled={busy || !text.trim()} onClick={() => void save()}>Сохранить</button>
          <div style={{ height: 8 }} />
          <button type="button" className="ks-btn secondary" disabled={busy || text === EQUIPMENT_REQUIRED_TEXT} onClick={() => setText(EQUIPMENT_REQUIRED_TEXT)}>Вернуть утвержденный текст</button>
        </>
      )}
    </main>
  );
}

function NewOrder({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const { kits } = useCatalog();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; full_name: string; groups?: { location: string | null; name?: string | null } | null }[]>([]);
  const [player, setPlayer] = useState<{ id: string; full_name: string; groups?: { name?: string | null } | null } | null>(null);
  const [pick, setPick] = useState<Record<string, { size: string; quantity: number }>>({});
  const [insc, setInsc] = useState('');
  const [number, setNumber] = useState('');
  const [inst, setInst] = useState(false);
  const [loc, setLoc] = useState('');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Ключ идемпотентности (#652, 0203): живет, пока заказ не создан. Повтор после обрыва связи вернет тот же заказ, а не второй.
  const orderKey = useRef(newReqKey());
  const settings = useClubSettings();
  useDirtyGuard(player !== null || Object.keys(pick).length > 0 || insc.trim() !== '' || number.trim() !== '' || custom.trim() !== '');
  const numberNote = useNumberNote(player?.id, number);

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      void supabase.from('players').select('id, full_name, groups(location, name)').ilike('full_name', `%${q.trim()}%`).order('full_name').limit(8).then(r => {
        if (!r.error) setFound((r.data ?? []) as unknown as { id: string; full_name: string; groups?: { location: string | null } | null }[]);
      });
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  // Номер подставляем сами, его можно поправить: сначала действующий игровой номер профиля (команда и сезон текущие), иначе из прежних заказов игрока.
  const prefillNumber = async (id: string) => {
    const pr = await supabase.from('players').select('groups(name), player_profiles(jersey_number, jersey_team, jersey_season_start)').eq('id', id).maybeSingle();
    if (!pr.error && pr.data) {
      const row = pr.data as unknown as { groups: { name: string } | null; player_profiles: JerseyRow | JerseyRow[] | null };
      const j = Array.isArray(row.player_profiles) ? row.player_profiles[0] : row.player_profiles;
      if (j && j.jersey_number !== null && j.jersey_number !== undefined && j.jersey_team === playerTeam(row.groups?.name) && j.jersey_season_start === seasonStart(today())) {
        setNumber(cur => (cur.trim() ? cur : String(j.jersey_number)));
        return;
      }
    }
    const r = await supabase.from('equipment_orders').select('number, ordered_on').eq('player_id', id);
    if (r.error) return;
    const n = knownNumbers(((r.data ?? []) as { number: string | null; ordered_on: string | null }[]).map(x => ({ ...x, player_id: id }))).get(id);
    if (n) setNumber(cur => (cur.trim() ? cur : n));
  };
  const total = (kits ?? []).reduce((s, k) => s + (pick[k.kit] ? k.price * pick[k.kit].quantity : 0), 0);
  const discError = settingNumberError(settings.values, 'equip.discPct') ?? settingNumberError(settings.values, 'equip.discRound');
  const save = async () => {
    if (!player) return;
    setBusy(true);
    setErr(null);
    const lines = Object.entries(pick).map(([kit, v]) => ({ kit, size: v.size, quantity: v.quantity }));
    const r = await supabase.rpc('eq_create_order', { p: player.id, lines, insc, num: number, inst, loc, custom_total: custom.trim() !== '' ? num(custom) : null, req: orderKey.current });
    setBusy(false);
    if (r.error) return setErr(errText(r.error.message));
    onDone();
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>Новый заказ</h1>
      {player ? (
        <ListRow avatar={player.full_name} title={player.full_name} end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} onClick={() => setPlayer(null)}>Сменить</button>} />
      ) : (
        <>
          <SearchInput label="Найти игрока" placeholder="Фамилия или имя (от 2 букв)" value={q} onChange={setQ} suggestions={found.map(f => f.full_name)} />
          {found.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} onClick={() => { setPlayer(p); if (!loc.trim() && p.groups?.location) setLoc(p.groups.location); void prefillNumber(p.id); }} />)}
        </>
      )}
      <h3>Что заказываем</h3>
      {!kits ? <Loading /> : kits.map(k => {
        const v = pick[k.kit];
        return (
          <div className="ks-card" key={k.kit}>
            <label className="ks-line" style={{ cursor: 'pointer' }}>
              <span><input type="checkbox" checked={!!v} onChange={e => setPick(p => { const n = { ...p }; if (e.target.checked) n[k.kit] = { size: '', quantity: 1 }; else delete n[k.kit]; return n; })} /> {k.kit}</span>
              <b>{gel(k.price)}</b>
            </label>
            {v && (
              <div className="two" style={{ marginTop: 8 }}>
                <input aria-label={`Размер: ${k.kit}`} placeholder="Размер" value={v.size} onChange={e => setPick(p => ({ ...p, [k.kit]: { ...v, size: e.target.value } }))} />
                <input aria-label={`Количество: ${k.kit}`} type="number" min={1} max={10} value={v.quantity} onChange={e => setPick(p => ({ ...p, [k.kit]: { ...v, quantity: Math.max(1, Math.min(10, Number(e.target.value) || 1)) } }))} />
              </div>
            )}
          </div>
        );
      })}
      <label className="field">Надпись<input value={insc} maxLength={40} onChange={e => setInsc(e.target.value)} /></label>
      <label className="field">Номер<input value={number} maxLength={10} onChange={e => setNumber(e.target.value)} /></label>
      {numberNote && <p className="ks-callout" role="status">{numberNote}</p>}
      <label className="field">Локация<input value={loc} maxLength={40} onChange={e => setLoc(e.target.value)} /></label>
      <div style={{ marginTop: 12 }}><SwitchRow id="inst" label="Рассрочка" checked={inst} onChange={setInst} /></div>
      <label className="field">Своя сумма, ₾ (только если нужна не каталожная цена; иначе пусто)<input inputMode="decimal" value={custom} onChange={e => setCustom(e.target.value)} /></label>
      {discError && <p className="error">Скидка не рассчитана: исправьте настройку в «Настройках клуба». {discError}</p>}
      <p className="muted">По каталогу: {gel(total)}</p>
      {custom.trim() === '' && <p className="muted">Скидку на комплект, если она положена, система посчитает сама после создания заказа.</p>}
      {err && <p className="error" style={{ marginBottom: 12 }}>{err}</p>}
      <button type="button" className="ks-btn" style={{ marginTop: 16 }} disabled={busy || !player || Object.keys(pick).length === 0 || (custom.trim() !== '' && Number.isNaN(num(custom)))} onClick={() => void save()}>Создать заказ</button>
    </main>
  );
}

// Строка заказа: размер и количество правятся отдельно по каждой вещи (0125).
function LineEditor({ line, locked, last, busy, onSave, onRemove }: { line: Line; locked: boolean; last: boolean; busy: boolean; onSave: (size: string, qty: number) => void; onRemove: () => void }) {
  const [size, setSize] = useState(line.size ?? '');
  const [qty, setQty] = useState(line.quantity);
  const dirty = size.trim() !== (line.size ?? '') || qty !== line.quantity;
  return (
    <div>
      <label className="field">Размер<input aria-label={`Размер: ${line.kit}`} placeholder="Например, 140" value={size} maxLength={40} onChange={e => setSize(e.target.value)} /></label>
      <label className="field">Количество<input aria-label={`Количество: ${line.kit}`} type="number" inputMode="numeric" min={1} max={10} value={qty} disabled={locked} onChange={e => setQty(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} /></label>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button type="button" className="ks-btn" style={{ flex: 1 }} disabled={busy || !dirty} onClick={() => onSave(size, qty)}>Сохранить</button>
        {!locked && !last && <button type="button" className="ks-btn secondary" style={{ flex: 1 }} disabled={busy} onClick={onRemove}>Убрать</button>}
      </div>
    </div>
  );
}

function OrderView({ order, knownNumber, onBack, onChanged }: { order: Order; knownNumber?: string; onBack: () => void; onChanged: (o: Order) => void }) {
  const [o, setO] = useState(order);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [payDate, setPayDate] = useState(today());
  const [payDateErr, setPayDateErr] = useState<string | null>(null);
  const [insc, setInsc] = useState(order.inscription ?? '');
  const [number, setNumber] = useState(order.number ?? '');
  const numberNote = useNumberNote(order.player_id ?? undefined, number);
  const [loc, setLoc] = useState(order.location ?? '');
  const [inst, setInst] = useState(order.installment);
  const [total, setTotal] = useState(String(order.total));
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { ask, dialog: confirmDialog } = useConfirm();
  const msgRef = useRef<HTMLParagraphElement>(null);
  const lastFresh = useRef<Order | null>(null);
  const [gone, setGone] = useState(false);
  const { kits: catalog } = useCatalog();
  const [addKit, setAddKit] = useState('');
  const [addSize, setAddSize] = useState('');
  const [orderedOn, setOrderedOn] = useState(order.ordered_on ?? '');
  const [cancelReason, setCancelReason] = useState('');
  // Журнал оплат заказа (#471, 0188): отмена оплаты и возврат. Ключ идемпотентности живет, пока операция не прошла: повторное нажатие после обрыва связи не задвоит запись.
  const [pays, setPays] = useState<Pay[]>([]);
  const [reason, setReason] = useState('');
  const [refundAmt, setRefundAmt] = useState('');
  const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);
  const payKey = useRef(newKey());
  const refundKey = useRef(newKey());
  // Кнопки внизу экрана, сообщение вверху: показываем его, чтобы ошибка сохранения не оставалась за кадром.
  useEffect(() => { msg && msgRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); }, [msg]);
  useEffect(() => { if (gone) onBack(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = async (): Promise<Order | null> => {
    const r = await supabase.from('equipment_orders').select(`${ORDER_COLS}, players(full_name)`).eq('id', order.id).maybeSingle();
    if (!r.error && r.data) {
      const d = r.data as unknown as Order;
      const fresh = { ...d, total: Number(d.total), paid: Number(d.paid) };
      setO(fresh);
      onChanged(fresh); // «Назад» через стек навигации список не перезагружает: без этого заказ открывается по старой копии
      return fresh;
    }
    return null;
  };
  // Скидка на комплект считается в базе (0208) при создании, правке, отмене и восстановлении заказа. Кнопка «Пересчитать» нужна после
  // исправления настроек или для проверки: показываем предпросмотр сервера и применяем его же расчет после подтверждения.
  const offerBundle = async (fresh: Order) => {
    if (!fresh.player_id) return setMsg({ ok: true, text: 'Скидку посчитать нельзя: у заказа нет игрока.' });
    const r = await supabase.rpc('eq_bundle_preview', { p: fresh.player_id });
    if (r.error) return setMsg({ ok: false, text: errText(r.error.message) });
    const pv = (r.data ?? {}) as BundlePreview;
    if (pv.state === 'unchecked') return setMsg({ ok: false, text: 'Скидка не рассчитана: исправьте настройки скидки в «Настройках клуба».' });
    if (!pv.changed) return setMsg({ ok: true, text: 'Суммы заказов игрока уже верные.' });
    const yes = await ask(bundleAsk('Пересчитать суммы по скидке на комплект?', fresh.players?.full_name ?? 'Игрок', pv, 'Применить'));
    if (!yes) return;
    await run('edit', () => supabase.rpc('eq_bundle_recalc', { p: fresh.player_id, mode: 'manual', expect: pv.fingerprint ?? null }), 'Суммы пересчитаны.');
  };
  const run = async (key: string, f: () => PromiseLike<{ error: { message: string } | null }>, ok?: string) => {
    setBusy(key);
    setMsg(null);
    const r = await f();
    setBusy(null);
    if (r.error) { setMsg({ ok: false, text: errText(r.error.message) }); return false; }
    if (ok) setMsg({ ok: true, text: ok });
    lastFresh.current = await refresh();
    void loadPays();
    return true;
  };
  const loadPays = async () => {
    const r = await supabase.from('service_payments').select('id, amount, paid_on, method, op, note, cancels').eq('kind', 'equipment').eq('ref_id', order.id).order('paid_on', { ascending: true });
    if (!r.error) setPays((r.data ?? []) as unknown as Pay[]);
  };
  useEffect(() => { void loadPays(); }, [order.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (gone) return null;
  const hist = o.equipment_order_status_history ?? [];
  const issued = new Map(o.equipment_issues.map(i => [i.kit, i]));
  const kitsInOrder = [...new Set(o.equipment_order_lines.map(l => l.kit))];

  // Шаг назад только для администратора (проверяет база). Спрашиваем подтверждение: запись попадет в историю.
  const stepBack = async () => {
    const prev = prevStatus(o.status);
    if (!prev) return;
    if (!(await ask({ title: 'Вернуть статус?', lines: [['Игрок', o.players?.full_name ?? 'Игрок'], ['Сейчас', orderStatusLabel(o.status)], ['Будет', orderStatusLabel(prev)]], note: 'Возврат попадет в историю статусов.', confirmLabel: 'Вернуть' }))) return;
    await run('status', () => supabase.rpc('eq_set_order_status', { o: o.id, st: prev }), 'Статус возвращен.');
  };
  const removeLine = async (l: Line) => {
    if (!l.id) return;
    if (!(await ask({ title: 'Убрать вещь из заказа?', lines: [['Игрок', o.players?.full_name ?? 'Игрок'], ['Вещь', `${l.kit}${l.size ? ` (${l.size})` : ''} × ${l.quantity}`]], note: 'Сумма заказа уменьшится на стоимость вещи.', confirmLabel: 'Убрать', danger: true }))) return;
    await run(`rm-${l.id}`, () => supabase.rpc('eq_delete_line', { l: l.id }), 'Вещь убрана.');
  };
  // Отмена и восстановление (#471, 0185): только администратор; платежи и суммы не меняются.
  const cancelOrder = async () => {
    const why = cancelReason.trim();
    if (!why) return setMsg({ ok: false, text: 'Укажите причину отмены.' });
    if (!(await ask({ title: 'Отменить заказ?', lines: [['Игрок', o.players?.full_name ?? 'Игрок'], ['Сумма', gel(o.total)], ['Оплачено', gel(o.paid)], ['Причина', why]], note: o.paid > 0 ? 'Оплата останется на заказе. Возврат денег решает администратор отдельно.' : 'Заказ можно будет восстановить.', confirmLabel: 'Отменить заказ', danger: true }))) return;
    if (await run('cancel', () => supabase.rpc('eq_cancel_order', { o: o.id, reason: why }), 'Заказ отменен.')) setCancelReason('');
  };
  // Восстановление меняет скидку на комплект: сначала предпросмотр сервера, подтверждение с суммами до и после, потом вызов с confirm = true.
  const restoreOrder = async () => {
    const r = await supabase.rpc('eq_restore_preview', { o: o.id });
    if (r.error) return setMsg({ ok: false, text: errText(r.error.message) });
    const pv = (r.data ?? {}) as BundlePreview;
    const yes = await ask(bundleAsk('Восстановить заказ?', o.players?.full_name ?? 'Игрок', pv, 'Восстановить', 'Заказ вернется в статус, который был до отмены.'));
    if (!yes) return;
    await run('restore', () => supabase.rpc('eq_restore_order', { o: o.id, note: null, expect: pv.fingerprint ?? null }), 'Заказ восстановлен.');
  };
  // Отмена оплаты и возврат денег (#471, 0188): только администратор, причина обязательна.
  const reversePayment = async (p: Pay) => {
    if (!(await ask({ title: 'Отменить оплату?', lines: [['Игрок', o.players?.full_name ?? 'Игрок'], ['Оплата', `${fmtDate(p.paid_on)} · ${gel(Number(p.amount))}`], ['Причина', reason.trim()]], note: 'Появится запись с минусом на ту же сумму. Саму оплату удалить нельзя.', confirmLabel: 'Отменить', danger: true }))) return;
    if (await run(`rev-${p.id}`, () => supabase.rpc('eq_reverse_payment', { pid: p.id, note: reason.trim(), req: newKey() }), 'Оплата отменена.')) setReason('');
  };
  const refund = async () => {
    const amt = num(refundAmt);
    if (!(await ask({ title: 'Записать возврат?', lines: [['Игрок', o.players?.full_name ?? 'Игрок'], ['Сумма', gel(amt)], ['Способ', method], ['Причина', reason.trim()]], note: 'Появится запись возврата с минусом. Деньги возвращаются вручную, итог заказа не меняется.', confirmLabel: 'Записать возврат', danger: true }))) return;
    if (await run('refund', () => supabase.rpc('eq_refund', { o: o.id, amt, d: null, mth: method, note: reason.trim(), req: refundKey.current }), 'Возврат записан.')) { setRefundAmt(''); setReason(''); refundKey.current = newKey(); }
  };
  const deleteOrder = async () => {
    if (!(await ask({ title: 'Удалить заказ?', lines: [['Игрок', o.players?.full_name ?? 'Игрок'], ['Сумма', gel(o.total)]], note: 'Заказ будет удален. Отменить нельзя.', confirmLabel: 'Удалить', danger: true }))) return;
    if (await run('del', () => supabase.rpc('eq_delete_order', { o: o.id }))) setGone(true);
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1 style={{ overflowWrap: 'anywhere' }}>{o.players?.full_name ?? 'Заказ'}</h1>
      <p className="muted">{o.ordered_on ? fmtDate(o.ordered_on) : 'Дата не указана'} · оплачено {gel(o.paid)} из {gel(o.total)}{o.installment ? ' · рассрочка' : ''}</p>
      {msg && <p ref={msgRef} role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}

      {isCancelled(o) ? (
        <>
          <h3>Заказ отменен</h3>
          <div className="ks-card">
            <div className="ks-line"><b>Отменен</b>{o.cancelled_at && <span className="muted">{fmtDate(o.cancelled_at.slice(0, 10))}</span>}</div>
            {o.cancel_reason && <p className="muted" style={{ marginTop: 8, overflowWrap: 'anywhere' }}>Причина: {o.cancel_reason}</p>}
            <p className="muted" style={{ marginTop: 8 }}>{o.paid > 0 ? `Оплачено ${gel(o.paid)}: к возврату, решает администратор.` : 'Оплат по заказу нет.'} Вещи, оплату и данные отмененного заказа менять нельзя.</p>
            <div className="ks-muted" style={{ fontSize: 13, marginTop: 8 }}>
              {o.equipment_order_lines.map((l, i) => <div key={i}>{l.kit}{l.size ? ` (${l.size})` : ''} × {l.quantity}{issued.has(l.kit) ? ' · выдано' : ''}</div>)}
            </div>
            <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={busy === 'restore'} onClick={() => void restoreOrder()}>Восстановить заказ</button>
          </div>
          {confirmDialog}
        </>
      ) : <>
      <h3>Статус заказа</h3>
      <div className="ks-card">
        <div className="ks-line"><b>{orderStatusLabel(o.status)}</b>{lastStatusDate(hist) && <span className="muted">с {fmtDate(lastStatusDate(hist) as string)}</span>}</div>
        {nextStatus(o.status) === 'issued' && !allKitsIssued(o.equipment_order_lines, o.equipment_issues) && (
          <p className="muted" style={{ marginTop: 8 }}>Статус «Выдан» станет доступен, когда будут выданы все вещи заказа.</p>
        )}
        {nextStatus(o.status) && (
          <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={busy === 'status' || (nextStatus(o.status) === 'issued' && !allKitsIssued(o.equipment_order_lines, o.equipment_issues))} onClick={() => void run('status', () => supabase.rpc('eq_set_order_status', { o: o.id, st: nextStatus(o.status) }), 'Статус обновлен.')}>
            Перевести: {orderStatusLabel(nextStatus(o.status))}
          </button>
        )}
        {prevStatus(o.status) && (
          <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy === 'status'} onClick={() => void stepBack()}>
            Вернуть: {orderStatusLabel(prevStatus(o.status))}
          </button>
        )}
        {hist.length > 0 && (
          <div className="ks-muted" style={{ fontSize: 13, marginTop: 8 }}>
            {[...hist].sort((a, b) => b.changed_at.localeCompare(a.changed_at)).map((h, i) => (
              <div key={i}>{fmtDate(h.changed_at.slice(0, 10))} · {orderStatusLabel(h.status)}{h.changed_by_name ? ` · ${h.changed_by_name}` : ''}</div>
            ))}
          </div>
        )}
      </div>

      <h3>Вещи и выдача</h3>
      <label className="field">Кто выдает (для отметок)<input value={who} maxLength={40} onChange={e => setWho(e.target.value)} /></label>
      {kitsInOrder.map(k => {
        const lines = o.equipment_order_lines.filter(l => l.kit === k);
        const i = issued.get(k);
        return (
          <div className="ks-card" key={k}>
            <div className="ks-line"><b>{k}</b><Pill tone={i ? 'success' : 'neutral'} dot>{i ? `Выдано ${fmtDate(i.issued_on)}` : 'Не выдано'}</Pill></div>
            {i?.issued_by && <div className="ks-muted" style={{ fontSize: 13 }}>выдал: {i.issued_by}</div>}
            {lines.map((l, n) => l.id
              ? <LineEditor key={`${l.id}-${l.size}-${l.quantity}`} line={l} locked={!!i} last={o.equipment_order_lines.length <= 1} busy={busy === `ln-${l.id}` || busy === `rm-${l.id}`}
                  onSave={(size, qty) => void run(`ln-${l.id}`, () => supabase.rpc('eq_edit_line', { l: l.id, sz: size, qty }), 'Сохранено.')} onRemove={() => void removeLine(l)} />
              : <div key={n} className="ks-muted" style={{ fontSize: 13 }}>{l.size ?? 'размер не указан'} × {l.quantity}</div>)}
            <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy === k} onClick={() => void run(k, () => supabase.rpc('eq_set_issued', { o: o.id, k, on_: !i, who }))}>{i ? 'Снять выдачу' : 'Отметить выдачу'}</button>
          </div>
        );
      })}

      <h3>Добавить вещь</h3>
      <div className="ks-card">
        <label className="field">Вещь<select value={addKit} onChange={e => setAddKit(e.target.value)}><option value="">Выберите вещь</option>{(catalog ?? []).filter(k => !issued.has(k.kit)).map(k => <option key={k.kit} value={k.kit}>{k.kit} — {gel(k.price)}</option>)}</select></label>
        <label className="field">Размер новой вещи<input value={addSize} maxLength={40} onChange={e => setAddSize(e.target.value)} /></label>
        <button type="button" className="ks-btn secondary" disabled={busy === 'add' || !addKit} onClick={() => void run('add', () => supabase.rpc('eq_add_line', { o: o.id, k: addKit, sz: addSize, qty: 1 }), 'Вещь добавлена.').then(ok => { if (ok) { setAddKit(''); setAddSize(''); } })}>Добавить в заказ</button>
      </div>

      <h3>Оплата</h3>
      <label className="field">Способ оплаты<select value={method} onChange={e => setMethod(e.target.value)}><option value="">Выберите способ</option><option>Наличные</option><option>Перевод</option></select></label>
      <label className="field">Сумма платежа, ₾<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field">Дата платежа<input type="date" max={today()} value={payDate} onChange={e => { setPayDate(e.target.value); setPayDateErr(null); }} /></label>
      {payDateErr && <p className="ks-callout" role="alert">{payDateErr}</p>}
      <button type="button" className="ks-btn" disabled={busy === 'pay' || !method || !payDate || amount.trim() === '' || Number.isNaN(num(amount)) || num(amount) <= 0} onClick={() => {
        if (payDate > today()) return setPayDateErr('Дата платежа не может быть в будущем.');
        void run('pay', () => supabase.rpc('eq_add_payment', { o: o.id, amt: num(amount), d: payDate, mth: method, req: payKey.current }), 'Платеж записан.').then(ok => { if (ok) { setAmount(''); setPayDate(today()); payKey.current = newKey(); } });
      }}>Записать платеж</button>

      {pays.length > 0 && (
        <>
          <h3>Журнал оплат</h3>
          <div className="ks-card">
            {pays.map(p => {
              const reversed = pays.some(x => x.cancels === p.id);
              const kind = p.op === 'reversal' ? 'Отмена оплаты' : p.op === 'refund' ? 'Возврат' : p.op === 'opening_balance' ? 'Внесено до начала учета' : reversed ? 'Оплата отменена' : 'Оплата';
              return (
                <div className="ks-line" key={p.id} style={{ alignItems: 'flex-start', marginBottom: 12 }}>
                  <span style={{ overflowWrap: 'anywhere' }}>{p.op === 'opening_balance' ? kind : `${fmtDate(p.paid_on)} · ${kind}${p.method ? ` · ${p.method}` : ''}${p.note ? ` · ${p.note}` : ''}`}</span>
                  <b>{gel(Number(p.amount))}</b>
                  {p.op === 'payment' && !reversed && (
                    <button type="button" className="ks-btn secondary" disabled={busy === `rev-${p.id}` || !reason.trim()} onClick={() => void reversePayment(p)}>Отменить оплату</button>
                  )}
                </div>
              );
            })}
          </div>
          <label className="field">Причина (для отмены оплаты и возврата)<input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
          <label className="field">Сумма возврата, ₾<input inputMode="decimal" value={refundAmt} onChange={e => setRefundAmt(e.target.value)} /></label>
          <button type="button" className="ks-btn secondary" disabled={busy === 'refund' || !method || !reason.trim() || refundAmt.trim() === '' || Number.isNaN(num(refundAmt)) || num(refundAmt) <= 0} onClick={() => void refund()}>Записать возврат</button>
        </>
      )}

      <h3>Данные заказа</h3>
      <label className="field">Надпись<input value={insc} maxLength={40} onChange={e => setInsc(e.target.value)} /></label>
      <label className="field">Номер<input value={number} maxLength={10} onChange={e => setNumber(e.target.value)} /></label>
      {numberNote && <p className="ks-callout" role="status">{numberNote}</p>}
      {!number.trim() && knownNumber && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={() => setNumber(knownNumber)}>Подставить номер {knownNumber} из другого заказа игрока</button>}
      <label className="field">Дата заказа<input type="date" max={today()} value={orderedOn} onChange={e => setOrderedOn(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy === 'date' || !orderedOn || orderedOn === (o.ordered_on ?? '')} onClick={() => void run('date', () => supabase.rpc('eq_set_order_date', { o: o.id, d: orderedOn }), 'Дата сохранена.')}>Сохранить дату</button>
      <label className="field">Локация<input value={loc} maxLength={40} onChange={e => setLoc(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy === 'edit'} onClick={() => void offerBundle(o)}>Пересчитать по скидке на комплект</button>
      <label className="field">Сумма заказа, ₾<input inputMode="decimal" value={total} onChange={e => setTotal(e.target.value)} /></label>
      <div style={{ marginTop: 12 }}><SwitchRow id="inst" label="Рассрочка" checked={inst} onChange={setInst} /></div>
      <button type="button" className="ks-btn" style={{ marginTop: 16 }} disabled={busy === 'edit' || Number.isNaN(num(total))} onClick={() => void run('edit', () => supabase.rpc('eq_edit_order', { o: o.id, insc, num: number, inst, loc, new_total: num(total) }), 'Сохранено.')}>Сохранить</button>
      <div style={{ height: 8 }} />
      <h3>Отмена заказа</h3>
      <label className="field">Причина отмены<input value={cancelReason} maxLength={200} onChange={e => setCancelReason(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy === 'cancel' || !cancelReason.trim()} onClick={() => void cancelOrder()}>Отменить заказ</button>
      <div style={{ height: 8 }} />
      <button type="button" className="ks-btn secondary" disabled={busy === 'del'} onClick={() => void deleteOrder()}>Удалить заказ</button>
      {confirmDialog}
      </>}
    </main>
  );
}
