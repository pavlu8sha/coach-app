import { useEffect, useState } from 'react';
import { errMsg, fmtDate } from '../lib/coach';
import { useUpcomingBirthdays, type BirthdayScope, type BirthdayWeek } from '../lib/upcomingBirthdays';
import { supabase } from '../lib/supabase';
import { isSection, type SectionId } from '../lib/adminMenu';
import { hasContact, loadMissed } from './MissedTrainings';
import { ListRow, Pill, SkeletonRows } from '../ui/components';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { tr } from '../i18n';

// «Требует внимания» (#1004, первая версия): дела администратора из уже хранимых данных, без своих статусов и реестров.
// Каждый источник читается отдельно: сбой одного показывается как ошибка этой строки, а не как «дел нет».
// Счетчики заявок и отмен — запросы только числа (head). Итог долгов (0350) считается на сервере
// из тех же обязательств, что и «Все долги» (club_dues), и кэшируется на 5 минут.
// Недошедшие уведомления — функция notifications_failed_recent (0336): таблица уведомлений клиенту закрыта.
// «Давно не были» — функция missed_trainings_list (0391), без тех, о ком родитель предупредил (0390).
// Строка ведет в «Журнал уведомлений» (#712, PR #1189), как только этот раздел есть в меню; до того она без перехода.
// Без прыжка при загрузке (18.12.2026): первое открытие — заглушка из строк геометрии ListRow вместо однострочного
// текста; повторное — последний показанный набор строк сразу, с тихим обновлением (урок 2026-11-26 в CLAUDE.md).

export type SignalId = 'leads' | 'cancel' | 'debts' | 'notify' | 'missed' | 'trialDecision' | 'equipmentReady' | 'birthdays';
/** Куда ведет строка: раздел и состояние его экрана (вкладка), как если бы администратор открыл его сам. */
export interface SignalTarget { section: SectionId; ui: { key: string; value: string; entry: 'list' | 'section' }[] }
interface Signal { id: SignalId; title: string; count: number | null; sum?: number; overdue?: number; unreachable?: number; week?: Pick<BirthdayWeek, 'start' | 'end'>; error: string | null }

/** Переход для недошедших уведомлений: журнал (#712), если его раздел уже есть в меню. */
export const notifyTarget = (has: (id: string) => boolean = isSection): SignalTarget | undefined =>
  has('journal') ? { section: 'journal' as SectionId, ui: [{ key: 'journal.origin', value: 'failed7', entry: 'section' }] } : undefined;

/** Куда ведет строка. */
export const TARGETS: Partial<Record<SignalId, SignalTarget>> = {
  leads: { section: 'leads', ui: [] },
  // Only this entry starts filtered; Back/discard removes the transient stage.
  trialDecision: { section: 'leads', ui: [
    { key: 'ld.filter', value: 'open', entry: 'section' },
    { key: 'ld.status', value: 'any', entry: 'section' },
    { key: 'ld.stage', value: 'present', entry: 'section' },
  ] },
  equipmentReady: { section: 'equip', ui: [{ key: 'eq.origin', value: 'ready', entry: 'section' }] },
  birthdays: { section: 'players', ui: [{ key: 'pl.origin', value: 'birthdays', entry: 'section' }] },
  cancel: { section: 'ind', ui: [{ key: 'ind.tab', value: 'cancel', entry: 'list' }] },
  debts: { section: 'money', ui: [{ key: 'sub', value: 'debtors', entry: 'list' }, { key: 'db.view', value: 'all', entry: 'section' }] },
  missed: { section: 'missed', ui: [] },
  ...(notifyTarget() ? { notify: notifyTarget() } : {}),
};

const DEBT_TTL = 5 * 60 * 1000;
let debtCache: { at: number; players: number; sum: number } | null = null;
// Поколение кэша: ответ, пришедший после выхода или смены пользователя, не попадает в кэш нового пользователя.
let generation = 0;
let lastAuthUser: string | undefined;
// Последний показанный набор строк блока и поколение, в котором он получен: повторное открытие «Еще» рисует его сразу.
let lastSignals: { gen: number; signals: Signal[] } | null = null;
/** Сброс кэша сводки долгов и последних строк блока (тесты и принудительное обновление). */
export const resetAttentionCache = () => { debtCache = null; lastSignals = null; generation++; lastAuthUser = undefined; };
/** Событие входа/выхода: при выходе и смене пользователя сводка долгов прежнего пользователя забывается. */
export function attentionAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  const id = session?.user?.id;
  if (ev === 'SIGNED_OUT' || (id && lastAuthUser && id !== lastAuthUser)) { debtCache = null; lastSignals = null; generation++; }
  if (ev === 'SIGNED_OUT') lastAuthUser = undefined;
  else if (id) lastAuthUser = id;
}

async function countWhere(table: string, column: string, value: string): Promise<{ count: number | null; error: string | null }> {
  const r = await supabase.from(table).select('id', { count: 'exact', head: true }).eq(column, value);
  if (r.error) return { count: null, error: errMsg(r.error) };
  return r.count === null || r.count === undefined ? { count: null, error: tr('Нет данных') } : { count: r.count, error: null };
}

async function loadDebts(force: boolean): Promise<{ count: number | null; sum?: number; error: string | null }> {
  if (!force && debtCache && Date.now() - debtCache.at < DEBT_TTL) return { count: debtCache.players, sum: debtCache.sum, error: null };
  const gen = generation;
  const r = await supabase.rpc('attention_debt_summary');
  if (r.error) {
    const missing = r.error.code === 'PGRST202' || r.error.code === '42883';
    return { count: null, error: missing ? tr('сводка долгов еще не установлена в базе (миграция 0350)') : errMsg(r.error) };
  }
  const row = Array.isArray(r.data) && r.data.length === 1 ? r.data[0] : null;
  const numeric = (x: unknown) => typeof x === 'number' || (typeof x === 'string' && x.trim() !== '') ? Number(x) : NaN;
  const count = numeric(row?.debtor_count);
  const sum = numeric(row?.debt_total);
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(sum) || sum < 0 || (count === 0) !== (sum === 0)) {
    return { count: null, error: tr('Нет данных') };
  }
  if (gen === generation) debtCache = { at: Date.now(), players: count, sum };
  return { count, sum, error: null };
}

async function loadNotify(): Promise<{ count: number | null; error: string | null }> {
  const r = await supabase.rpc('notifications_failed_recent');
  if (r.error) return { count: null, error: r.error.message.includes('Could not find the function') ? tr('счетчик еще не установлен в базе (миграция 0336)') : errMsg(r.error) };
  const n = r.data === null || r.data === undefined ? NaN : Number(r.data);
  return Number.isFinite(n) ? { count: n, error: null } : { count: null, error: tr('Нет данных') };
}

async function loadMissedCount() {
  const { rows, error } = await loadMissed();
  if (!rows) return { count: null, error };
  const pending = rows.filter(p => !p.away_until);
  return { count: pending.length, unreachable: pending.filter(p => !hasContact(p)).length, error: null };
}

async function loadLeads() {
  const total = await countWhere('trials', 'status', 'new');
  if (!total.count) return total;
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  // Два отдельных запроса могут увидеть разные состояния очереди.
  // Если детализация недоступна, сохраняем проверенное общее число и переход.
  try {
    const r = await supabase.from('trials').select('id', { count: 'exact', head: true })
      .eq('status', 'new').lt('created_at', cutoff);
    if (!r.error && r.count != null && Number.isInteger(r.count) && r.count >= 0 && r.count <= total.count) {
      return { ...total, overdue: r.count };
    }
  } catch { /* Повтор доступен через обновление сводки. */ }
  return total;
}

// #1615: the visit has been recorded, but the club has not decided yet (0319/0481).
// Do not infer attendance from an elapsed appointment or the legacy trial status.
async function loadTrialDecisions(): Promise<{ count: number | null; error: string | null }> {
  try {
    const r = await supabase.from('trials').select('id', { count: 'exact', head: true })
      .eq('status', 'trial').eq('stage', 'present');
    if (r.error) return { count: null, error: errMsg(r.error) };
    return typeof r.count === 'number' && Number.isSafeInteger(r.count) && r.count >= 0
      ? { count: r.count, error: null } : { count: null, error: tr('Нет данных') };
  } catch {
    return { count: null, error: tr('Не удалось загрузить') };
  }
}

// #1615: count orders in the authoritative lifecycle state, not products or debtors.
async function loadEquipmentReady(): Promise<{ count: number | null; error: string | null }> {
  try {
    const r = await supabase.from('equipment_orders').select('id', { count: 'exact', head: true }).eq('status', 'ready');
    if (r.error) return { count: null, error: errMsg(r.error) };
    return typeof r.count === 'number' && Number.isSafeInteger(r.count) && r.count >= 0
      ? { count: r.count, error: null } : { count: null, error: tr('Нет данных') };
  } catch { return { count: null, error: tr('Не удалось загрузить') }; }
}

/** Загрузка всех сигналов: каждый источник независим, ошибка одного не скрывает остальные. */
export async function loadSignals(force = false): Promise<Signal[]> {
  const [leads, cancel, debts, notify, missed, trialDecision, equipmentReady] = await Promise.all([
    loadLeads().catch(() => ({ count: null, error: tr('Не удалось загрузить') })),
    countWhere('booking_cancellations', 'status', 'awaiting').catch(() => ({ count: null, error: tr('Не удалось загрузить') })),
    loadDebts(force).catch(() => ({ count: null, error: tr('Не удалось загрузить') })),
    loadNotify().catch(() => ({ count: null, error: tr('Не удалось загрузить') })),
    loadMissedCount(),
    loadTrialDecisions(),
    loadEquipmentReady(),
  ]);
  return [
    { id: 'leads', title: tr('Новые заявки'), ...leads },
    { id: 'cancel', title: tr('Отмены записей ждут решения'), ...cancel },
    { id: 'debts', title: tr('Долги игроков'), ...debts },
    { id: 'notify', title: tr('Уведомления не дошли'), ...notify },
    { id: 'missed', title: tr('Давно не были'), ...missed },
    { id: 'trialDecision', title: tr('После пробной ждут решения'), ...trialDecision },
    { id: 'equipmentReady', title: tr('Экипировка готова к выдаче'), ...equipmentReady },
  ];
}

const subOf = (s: Signal): string => {
  if (s.error) return tr('Не удалось проверить: {x}. Нажмите, чтобы повторить', { x: s.error });
  if (s.id === 'leads' && s.overdue === undefined) return tr('Срок ожидания неизвестен. Обновите сводку.');
  if (s.id === 'leads' && s.overdue) return tr('Ждут первого контакта более суток: {n}', { n: s.overdue });
  if (s.id === 'leads') return tr('Ждут первого контакта');
  if (s.id === 'birthdays' && s.week) return tr('С {from} по {to} · 7 дней', { from: fmtDate(s.week.start), to: fmtDate(s.week.end) });
  if (s.id === 'equipmentReady') return tr('Откройте заказы в статусе «Готов к выдаче»');
  if (s.id === 'trialDecision') return tr('Пробная состоялась. Решите, что дальше.');
  if (s.id === 'notify') return tr('За последние 7 дней: получатель не получил сообщение от бота');
  if (s.id === 'missed' && s.unreachable) return tr('От трех пропусков подряд · без контакта в Telegram: {n}', { n: s.unreachable });
  if (s.id === 'missed') return tr('Три пропуска подряд или больше, родитель не предупредил');
  if (s.id === 'cancel') return tr('Решить, что делать с оплатой: перенести, вернуть или оставить');
  return tr('Игроков с долгом: {x}, всего {x2}', { x: String(s.count), x2: gel(s.sum ?? 0) });
};

/** Запомненные строки, если они получены текущим пользователем (после выхода и смены пользователя их нет). */
const remembered = (): Signal[] | null => (lastSignals && lastSignals.gen === generation ? lastSignals.signals : null);

/** Заглушка на время первой загрузки: две строки той же геометрии, что ListRow с заголовком и подписью в одну и две строки. */
function AttentionSkeleton() {
  return (
    <div role="status" aria-label={tr('Проверяю заявки, отмены, долги и уведомления…')}>
      <div aria-hidden="true">
        {[2, 3].map(lines => (
          <div className="ks-skel" key={lines}>
            <span className="t">
              <i style={{ width: '45%' }} />
              <i style={{ width: '85%' }} />
              {lines > 2 && <i style={{ width: '60%' }} />}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Блок «Требует внимания» вверху «Еще»: только строки, где есть что делать, или ошибка загрузки. */
export default function Attention({ onOpen, birthdayScope }: { onOpen: (t: SignalTarget) => void; birthdayScope?: BirthdayScope }) {
  const [signals, setSignals] = useState<Signal[] | null>(remembered);
  const [reload, setReload] = useState(0);
  // Birthday reads are independent of the cached task signals: neither a slow
  // roster nor last week's cached result blocks or changes the other rows.
  const birthdays = useUpcomingBirthdays(birthdayScope, false, reload);
  useEffect(() => {
    let live = true;
    const gen = generation;
    void loadSignals(reload > 0).then(s => {
      if (gen === generation) lastSignals = { gen, signals: s };
      if (live) setSignals(s);
    });
    return () => { live = false; };
  }, [reload]);

  const refresh = () => { setSignals(null); setReload(n => n + 1); };
  const birthdaySignal: Signal | null = birthdays ? ('error' in birthdays
    ? { id: 'birthdays', title: tr('Дни рождения на неделю'), count: null, error: tr('Не удалось загрузить данные') }
    : { id: 'birthdays', title: tr('Дни рождения на неделю'), count: birthdays.week.rows.length, week: birthdays.week, error: null }) : null;
  const birthdayPending = !!birthdayScope && !birthdays;
  const shown = [...(signals ?? []), ...(birthdaySignal ? [birthdaySignal] : [])].filter(s => s.error || (s.count ?? 0) > 0);
  return (
    <div className="ks-attention">
      <p className="ks-label">{tr('Требует внимания')}</p>
      {!signals ? <AttentionSkeleton />
        : shown.length === 0 && !birthdayPending ? <p className="muted">{tr('Нет дел, требующих внимания')}</p>
        : shown.map(s => (
          <ListRow
            key={s.id}
            title={s.title}
            sub={[subOf(s)]}
            end={s.error ? <Pill tone="danger">{tr('Ошибка')}</Pill> : <Pill tone="warning">{String(s.count)}</Pill>}
            onClick={s.error ? refresh : TARGETS[s.id] ? () => onOpen(TARGETS[s.id]!) : undefined}
          />
        ))}
      {signals && birthdayPending && <SkeletonRows count={1} />}
      {signals && <button type="button" className="ks-btn secondary" onClick={refresh}>{tr('Обновить сводку')}</button>}
    </div>
  );
}
