import { clubClock } from './clubTime';
import { operations, type CashOperations } from './cashOperations';
import { calculateDues, dayOf, type CalculatedDue, type Pl } from './cashDuesCalculation';
import type { CashAuthorization } from './cashMutationScope';
import { readDuesData } from './cashDuesData';
import { loadRemoteDues, REMOTE_STATUS } from './remoteCash';

export * from './cashDuesCalculation';
/** incomeTarget: обязательство для строки «Доход филиала» (0489); у онлайн-подписки его нет. */
export type Due = Omit<CalculatedDue, 'target'> & CashOperations & { incomeTarget?: string };

function bindPayment({ target, ...row }: CalculatedDue, player: string): Due {
  const actions = (): CashOperations => {
    switch (row.kind) {
      case 'sub': return operations.subscription(player, target);
      case 'eq': return operations.equipment(target);
      case 'ind': return operations.individual(target, player);
      case 'extra': return operations.extra(target, player);
      case 'camp': return operations.camp(target);
      case 'match': return operations.match(target, player);
      case 'event': return operations.event(target, player);
      case 'visit': return operations.guest(target, player);
      case 'own_visit': return operations.ownVisit(target, player);
      case 'club_event': return operations.clubEvent(target, player);
      case 'remote': throw new Error('remote dues are loaded separately'); // строит remoteCash.ts
    }
  };
  return { ...row, ...actions(), incomeTarget: target };
}

export async function loadDues(p: Pl, nextDue: boolean, auth: CashAuthorization, now = new Date()): Promise<{ dues: Due[]; missing: string[]; uncalc: boolean; closed?: string }> {
  if (p.status === REMOTE_STATUS) return loadRemoteDues(p, auth); // дистанционный ученик: ни абонемента, ни занятий клуба у него нет
  const data = await readDuesData(p, auth);
  const time = clubClock(now);
  const result = calculateDues(p, data, dayOf(now.toISOString()) + 'T' + time, nextDue);
  return { ...result, dues: result.dues.map(row => bindPayment(row, p.id)) };
}
