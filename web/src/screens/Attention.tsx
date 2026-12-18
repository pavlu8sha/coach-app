import { useEffect, useState } from 'react';
import { errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { isSection, type SectionId } from '../lib/adminMenu';
import { ListRow, Pill } from '../ui/components';
import { gel } from './MonthPayments';
import { tr } from '../i18n';

// «Требует внимания» (#1004, первая версия): дела администратора из уже хранимых данных, без своих статусов и реестров.
// Каждый источник читается отдельно: сбой одного показывается как ошибка этой строки, а не как «дел нет».
// Счетчики заявок и отмен — запросы только числа (head), долги — та же сводка club_dues, что и «Все долги»,
// поэтому ее результат держится 5 минут и не пересчитывается при каждом открытии «Еще».
// Недошедшие уведомления — функция notifications_failed_recent (0336): таблица уведомлений клиенту закрыта.
// Строка ведет в «Журнал уведомлений» (#712, PR #1189), как только этот раздел есть в меню; до того она без перехода.
// Без прыжка при загрузке (18.12.2026): первое открытие — заглушка из строк геометрии ListRow вместо однострочного
// текста; повторное — последний показанный набор строк сразу, с тихим обновлением (урок 2026-11-26 в CLAUDE.md).

export type SignalId = 'leads' | 'cancel' | 'debts' | 'notify';
/** Куда ведет строка: раздел и состояние его экрана (вкладка), как если бы администратор открыл его сам. */
export interface SignalTarget { section: SectionId; ui: { key: string; value: string; entry: 'list' | 'section' }[] }
interface Signal { id: SignalId; title: string; count: number | null; sum?: number; error: string | null }

/** Переход для недошедших уведомлений: журнал (#712), если его раздел уже есть в меню. */
export const notifyTarget = (has: (id: string) => boolean = isSection): SignalTarget | undefined =>
  has('journal') ? { section: 'journal' as SectionId, ui: [] } : undefined;

/** Куда ведет строка. */
export const TARGETS: Partial<Record<SignalId, SignalTarget>> = {
  leads: { section: 'leads', ui: [] },
  cancel: { section: 'ind', ui: [{ key: 'ind.tab', value: 'cancel', entry: 'list' }] },
  debts: { section: 'money', ui: [{ key: 'sub', value: 'debtors', entry: 'list' }, { key: 'db.view', value: 'all', entry: 'section' }] },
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
  const r = await supabase.rpc('club_dues');
  if (r.error) return { count: null, error: errMsg(r.error) };
  const byPlayer = new Map<string, number>();
  ((r.data ?? []) as { player_id: string; debt: number }[]).forEach(x => { const d = Number(x.debt); if (d > 0) byPlayer.set(x.player_id, (byPlayer.get(x.player_id) ?? 0) + d); });
  const sum = Math.round([...byPlayer.values()].reduce((s, x) => s + x, 0) * 100) / 100;
  if (gen === generation) debtCache = { at: Date.now(), players: byPlayer.size, sum };
  return { count: byPlayer.size, sum, error: null };
}

async function loadNotify(): Promise<{ count: number | null; error: string | null }> {
  const r = await supabase.rpc('notifications_failed_recent');
  if (r.error) return { count: null, error: r.error.message.includes('Could not find the function') ? tr('счетчик еще не установлен в базе (миграция 0336)') : errMsg(r.error) };
  const n = r.data === null || r.data === undefined ? NaN : Number(r.data);
  return Number.isFinite(n) ? { count: n, error: null } : { count: null, error: tr('Нет данных') };
}

/** Загрузка всех сигналов: каждый источник независим, ошибка одного не скрывает остальные. */
export async function loadSignals(force = false): Promise<Signal[]> {
  const [leads, cancel, debts, notify] = await Promise.all([
    countWhere('trials', 'status', 'new').catch(() => ({ count: null, error: tr('Не удалось загрузить') })),
    countWhere('booking_cancellations', 'status', 'awaiting').catch(() => ({ count: null, error: tr('Не удалось загрузить') })),
    loadDebts(force).catch(() => ({ count: null, error: tr('Не удалось загрузить') })),
    loadNotify().catch(() => ({ count: null, error: tr('Не удалось загрузить') })),
  ]);
  return [
    { id: 'leads', title: tr('Новые заявки'), ...leads },
    { id: 'cancel', title: tr('Отмены записей ждут решения'), ...cancel },
    { id: 'debts', title: tr('Долги игроков'), ...debts },
    { id: 'notify', title: tr('Уведомления не дошли'), ...notify },
  ];
}

const subOf = (s: Signal): string => {
  if (s.error) return tr('Не удалось проверить: {x}. Нажмите, чтобы повторить', { x: s.error });
  if (s.id === 'leads') return tr('Ждут первого контакта');
  if (s.id === 'notify') return tr('За последние 7 дней: получатель не получил сообщение от бота');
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
export default function Attention({ onOpen }: { onOpen: (t: SignalTarget) => void }) {
  const [signals, setSignals] = useState<Signal[] | null>(remembered);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    const gen = generation;
    void loadSignals(reload > 0).then(s => {
      if (gen === generation) lastSignals = { gen, signals: s };
      if (live) setSignals(s);
    });
    return () => { live = false; };
  }, [reload]);

  const shown = (signals ?? []).filter(s => s.error || (s.count ?? 0) > 0);
  return (
    <div className="ks-attention">
      <p className="ks-label">{tr('Требует внимания')}</p>
      {!signals ? <AttentionSkeleton />
        : shown.length === 0 ? <p className="muted">{tr('Новых заявок, отмен без решения, долгов и недошедших уведомлений нет')}</p>
        : shown.map(s => (
          <ListRow
            key={s.id}
            title={s.title}
            sub={[subOf(s)]}
            end={s.error ? <Pill tone="danger">{tr('Ошибка')}</Pill> : <Pill tone="warning">{String(s.count)}</Pill>}
            onClick={s.error ? () => { setSignals(null); setReload(n => n + 1); } : TARGETS[s.id] ? () => onOpen(TARGETS[s.id]!) : undefined}
          />
        ))}
    </div>
  );
}
