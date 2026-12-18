import { addDays, fmtDate, today } from '../../lib/coach';
import { ListRow, Pill } from '../../ui/components';
import { MoreMenu } from '../../ui/MoreMenu';
import { Loading } from '../Message';
import { gel } from '../MonthPayments';
import { tr } from '../../i18n';
import type { useCashDayReport } from './useCashDayReport';

export function CashDayList({ report }: { report: ReturnType<typeof useCashDayReport> }) {
  const { day, setDay, todayRows, todayFailed, totals, retry, cancelPay, changeMethod, dialog } = report;
  return (
    <>
      <h2 className="ks-list-head"><span>{day === today() ? tr('Внесено сегодня') : tr('Внесено {x}', { x: fmtDate(day) })}</span><span>{totals ? gel(totals.total) : ''}</span></h2>
      <div className="ks-quickdates" role="group" aria-label={tr('Быстрый выбор даты')}>
        <button type="button" className={day === today() ? 'ks-btn sm' : 'ks-btn sm secondary'} aria-pressed={day === today()} onClick={() => setDay(today())}>{tr('Сегодня')}</button>
        <button type="button" className={day === addDays(today(), -1) ? 'ks-btn sm' : 'ks-btn sm secondary'} aria-pressed={day === addDays(today(), -1)} onClick={() => setDay(addDays(today(), -1))}>{tr('Вчера')}</button>
      </div>
      <label className="field" style={{ marginBottom: 8 }}>{tr('Дата')}<input type="date" aria-label={tr('Дата платежей')} value={day} max={today()} onChange={e => e.target.value && setDay(e.target.value)} /></label>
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
          <div className="ks-tile"><b>{tr('Наличные')}</b>{gel(totals.cash)}</div>
          <div className="ks-tile"><b>{tr('Перевод')}</b>{gel(totals.transfer)}</div>
          <div className="ks-tile"><b>{tr('Всего')}</b>{gel(totals.total)}</div>
        </div>
      )}
      {!todayRows ? <Loading /> : todayRows.length === 0 ? (todayFailed.length === 0 ? <p className="muted">{tr('В этот день платежей нет.')}</p> : null) : todayRows.map(x => {
        const name = x.players?.full_name ?? tr('Игрок');
        const can = x.canCorrect;
        const pill = <Pill tone={Number(x.amount) < 0 ? 'danger' : 'success'}>{gel(Number(x.amount))}</Pill>;
        // отмена оплаты абонемента — пункт меню «⋯» строки; окно подтверждения прежнее (cancelPay)
        const end = can ? (
          <>
            {pill}
            <MoreMenu label={tr('Действия: {name}', { name })} items={[...(x.method === 'Наличные' || x.method === 'Перевод' ? [{ label: tr('Изменить способ оплаты'), onSelect: () => void changeMethod(x) }] : []), { label: tr('Отменить оплату'), onSelect: () => void cancelPay(x) }]} />
          </>
        ) : pill;
        return <div key={x.what + x.id}><ListRow title={name} sub={[x.sub]} end={end} /></div>;
      })}
      {dialog}
      <p className="ks-muted" style={{ fontSize: 13 }}>{tr('В списке оплаты за день: абонементы, сборы, экипировка и занятия. У оплаты абонемента через «⋯» можно изменить способ или отменить ее; остальные оплаты отменяются в своих разделах.')}</p>
    </>
  );
}
