import { tr } from '../i18n';
import { cashRequest, requireCashAuthorization, type CashAuthorization } from './cashMutationScope';
import type { Due } from './cashDues';
import { SECTIONS, type Pl } from './cashDuesCalculation';
import { clubDay } from './clubTime';
import { fmtDate } from './coach';
import { newFeeKey } from './feePay';
import { remoteDate, remoteError, remoteMissing, remotePaidAhead, type RemoteAdminData, type RemoteMember } from './remoteCoach';
import { supabase } from './supabase';

// Подписка «Тренер онлайн» в «Приеме оплат» (условия К1–К8: docs/REMOTE_COACH_ACCEPTANCE.md).
// Отдельного пути записи нет: та же remote_confirm_payment (0430), что во вкладке «Подписка».
export const REMOTE_STATUS = 'remote';

const isAdminData = (d: unknown): d is RemoteAdminData => {
  const x = d as RemoteAdminData | null;
  return Boolean(x && typeof x === 'object' && x.settings && typeof x.settings.enabled === 'boolean' && Array.isArray(x.members));
};

/** Ученики по части имени. missing: функций 0430 в базе нет, это не ошибка; failed: список не загрузился, пустым его считать нельзя. */
export async function findRemoteStudents(q: string): Promise<{ rows: Pl[]; failed: boolean; missing: boolean }> {
  const failed = { rows: [], failed: true, missing: false };
  try {
    const r = await supabase.rpc('remote_admin');
    if (r.error) return remoteMissing(r.error) ? { rows: [], failed: false, missing: true } : failed;
    if (!isAdminData(r.data)) return failed;
    const needle = q.trim().toLowerCase();
    const rows = r.data.members.filter(m => m.name.toLowerCase().includes(needle)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 10)
      .map(m => ({ id: m.player_id, full_name: m.name, group_id: null, groups: null, status: REMOTE_STATUS }));
    return { rows, failed: false, missing: false };
  } catch {
    return failed;
  }
}

/** Экран устарел: повтор с теми же данными база не примет, данные ученика надо перечитать. */
const STALE = ['price changed', 'subscription changed', 'already paid ahead', 'subscription is off', 'forbidden'];
export const remoteCashError = (e: { message: string }): { text: string; stale: boolean } => ({
  text: e.message.includes('subscription changed') ? tr('Срок подписки изменился. Возможно, оплата уже записана: проверьте срок ниже, прежде чем записывать новую.') : remoteError(e),
  stale: STALE.some(k => e.message.includes(k)),
});

function remoteDue(m: RemoteMember, price: number): Due {
  const start = m.renew_from ? remoteDate(m.renew_from) : fmtDate(clubDay());
  return {
    // конец оплаченного времени входит в ключ: у следующего месяца свой ключ запроса
    key: `remote${m.member_id}|${m.renew_from ?? ''}`, kind: 'remote', section: SECTIONS[10], title: tr('Тренер онлайн: месяц с {date}', { date: start }),
    sub: m.renew_from ? tr('Оплачено до {date}', { date: remoteDate(m.renew_from) }) : m.state === 'ended' ? tr('прошлый месяц закончился') : tr('первая оплата'),
    due: price, paid: 0, advance: Boolean(m.renew_from),
    pay: (auth, _amount, method, date, req) => cashRequest(auth, () => supabase.rpc('remote_confirm_payment', { p_member: m.member_id, p_price: price, p_renew_from: m.renew_from, p_method: method, p_paid_on: date, p_req: req ?? newFeeKey() }))
      .then(r => {
        const d = r.data as { ends_at?: string; duplicate?: boolean } | null;
        return { error: r.error, duplicate: Boolean(d?.duplicate), note: d?.ends_at ? tr('Оплата записана, подписка до {date}. Родитель получит сообщение.', { date: remoteDate(d.ends_at) }) : undefined };
      }),
  };
}

/** Что можно принять у дистанционного ученика; closed: почему записать оплату нельзя. */
export async function loadRemoteDues(p: Pl, auth: CashAuthorization): Promise<{ dues: Due[]; missing: string[]; uncalc: boolean; closed?: string }> {
  const r = await cashRequest(auth, () => supabase.rpc('remote_admin'));
  requireCashAuthorization(auth);
  if (r.error) throw r.error;
  if (!isAdminData(r.data)) throw new Error('Missing cash data');
  const none = (closed: string) => ({ dues: [], missing: [], uncalc: false, closed });
  const { settings, members } = r.data;
  const m = members.find(x => x.player_id === p.id);
  if (!m) return none(tr('Этой заявки или подписки больше нет.'));
  if (!settings.enabled || settings.price === null) return none(tr('Подписка выключена: новую оплату записать нельзя.'));
  if (remotePaidAhead(m)) return none(tr('Следующий месяц уже оплачен.'));
  return { dues: [remoteDue(m, Number(settings.price))], missing: [], uncalc: false };
}
