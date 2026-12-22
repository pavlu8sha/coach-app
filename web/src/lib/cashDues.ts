import { operations, type CashOperations } from './cashOperations';
import { calculateDues, dayOf, type CalculatedDue, type Pl } from './cashDuesCalculation';
import type { CashAuthorization } from './cashMutationScope';
import { readDuesData } from './cashDuesData';

export * from './cashDuesCalculation';
export type Due = Omit<CalculatedDue, 'target'> & CashOperations;

function bindPayment({ target, ...row }: CalculatedDue, player: string): Due {
  const actions = () => {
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
    }
  };
  return { ...row, ...actions() };
}

export async function loadDues(p: Pl, nextDue: boolean, auth: CashAuthorization, now = new Date()) {
  const data = await readDuesData(p, auth);
  const time = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Tbilisi', hour: '2-digit', minute: '2-digit' });
  const result = calculateDues(p, data, dayOf(now.toISOString()) + 'T' + time, nextDue);
  return { ...result, dues: result.dues.map(row => bindPayment(row, p.id)) };
}
