import { addDays, fmtDate, today } from '../../lib/coach';
import { PAYMENT_METHODS, isPaymentMethod, CASH } from '../../lib/paymentMethods';
import type { CashDay } from '../../lib/cashDay';
import { ListRow, Pill } from '../../ui/components';
import { MoreMenu } from '../../ui/MoreMenu';
import { Loading } from '../Message';
import { formatGroupedClubAmount as gel } from '../../lib/currency';
import { tr } from '../../i18n';

type DayRow = CashDay['rows'][number];
export function CashDayList({ day, onDayChange, cashDay, retry, cancelPay, changeMethod }: {
  day: string; onDayChange: (day: string) => void; cashDay: CashDay | null; retry: () => void;
  cancelPay: (row: DayRow) => Promise<void>; changeMethod?: (row: DayRow) => Promise<void>; // нет у локального администратора: база ему отказывает
}) {
  const todayRows = cashDay?.rows ?? null;
  const todayFailed = cashDay?.failed ?? []; // #691
  const totals = cashDay?.totals ?? null;
  return (
    <>
      <h2 className="ks-list-head"><span>{day === today() ? tr('Внесено сегодня') : tr('Внесено {x}', { x: fmtDate(day) })}</span><span>{totals ? gel(totals.total) : ''}</span></h2>
      <div className="ks-quickdates" role="group" aria-label={tr('Быстрый выбор даты')}>
        <button type="button" className={day === today() ? 'ks-btn sm' : 'ks-btn sm secondary'} aria-pressed={day === today()} onClick={() => onDayChange(today())}>{tr('Сегодня')}</button>
        <button type="button" className={day === addDays(today(), -1) ? 'ks-btn sm' : 'ks-btn sm secondary'} aria-pressed={day === addDays(today(), -1)} onClick={() => onDayChange(addDays(today(), -1))}>{tr('Вчера')}</button>
      </div>
      <label className="field" style={{ marginBottom: 8 }}>{tr('Дата')}<input type="date" aria-label={tr('Дата платежей')} value={day} max={today()} onChange={e => e.target.value && onDayChange(e.target.value)} /></label>
      {todayRows && todayFailed.length > 0 && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Касса за день загружена не полностью')}</b>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Не удалось загрузить: {list}.', { list: todayFailed.join(', ') })}</p>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Список ниже неполный, итог за день не показан, пока данные не загрузятся.')}</p>
          <button type="button" className="ks-btn secondary" onClick={retry}>{tr('Повторить')}</button>
        </div>
      )}
      {todayRows && totals && todayRows.length > 0 && (
        <div className="ks-tiles" style={{ marginBottom: 12, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          {PAYMENT_METHODS.map(method => (
            <div key={method} className="ks-tile"><b>{tr(method)}</b>{gel(method === CASH ? totals.cash : totals.transfer)}</div>
          ))}
          <div className="ks-tile"><b>{tr('Всего')}</b>{gel(totals.total)}</div>
        </div>
      )}
      {!todayRows ? <Loading /> : todayRows.length === 0 ? (todayFailed.length === 0 ? <p className="muted">{tr('В этот день платежей нет.')}</p> : null) : todayRows.map(x => {
        const name = x.players?.full_name ?? tr('Игрок');
        const items = [
          ...(changeMethod && x.source && isPaymentMethod(x.method) ? [{ label: tr('Изменить способ оплаты'), onSelect: () => void changeMethod(x) }] : []),
          ...(x.canCorrect ? [{ label: tr('Отменить оплату'), onSelect: () => void cancelPay(x) }] : []),
        ];
        const pill = <Pill tone={Number(x.amount) < 0 ? 'danger' : 'success'}>{gel(Number(x.amount))}</Pill>;
        // изменить способ можно у любой оплаты (0442); отмена оплаты абонемента — пункт меню «⋯» строки; окно подтверждения прежнее (cancelPay)
        const end = items.length > 0 ? (
          <>
            {pill}
            <MoreMenu label={tr('Действия: {name}', { name })} items={items} />
          </>
        ) : pill;
        return <div key={x.what + x.id}><ListRow title={name} sub={[x.sub ?? [x.what, x.method].filter(Boolean).join(' · ')]} end={end} /></div>;
      })}
    </>
  );
}
