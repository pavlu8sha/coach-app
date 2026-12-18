import { useEffect, useState } from 'react';
import { coachError, errMsg } from '../../lib/coach';
import { DUPLICATE_PAYMENT_NOTE } from '../../lib/paymentAdd';
import { duplicateFeePayNote } from '../../lib/feePay';
import { EmptyState } from '../../ui/components';
import { BackNav } from '../../ui/nav';
import { Failure, Loading } from '../Message';
import { campPaymentDuplicateNote } from '../../lib/campPay';
import { useClubSettings } from '../../lib/clubSettings';
import { nextMonthDueFor } from '../../lib/nextMonth';
import { dueSubtotal, loadDues, SECTIONS, type Due, type Pl } from '../../lib/cashDues';
import { gel } from '../MonthPayments';
import { tr } from '../../i18n';
import { DueCard } from './DueCard';

const JUMPS = [
  { label: 'Абонемент', section: 'Абонемент' }, { label: 'Экипировка', section: 'Экипировка' },
  { label: 'Индивидуальные', section: 'Индивидуальные и вратари' }, { label: 'Дополнительные', section: 'Дополнительные тренировки' },
  { label: 'Сборы', section: 'Сборы' }, { label: 'Матчи', section: 'Взносы матчей' }, { label: 'События', section: 'Взносы событий' }, { label: 'Мероприятия', section: 'Мероприятия' },
  { label: 'Доп. посещения', section: 'Доп. посещения' }, { label: 'За визит', section: 'Оплата за визит' },
];

export function PlayerDues({ player, onBack, embedded = false, sharedMethod, jumps = false }: { player: Pl; onBack?: () => void; embedded?: boolean; sharedMethod?: string; jumps?: boolean }) {
  const nextDue = nextMonthDueFor(useClubSettings().values); // с N-го числа (по умолчанию 22) следующий месяц — долг, не «вперед» (0230)
  const [dues, setDues] = useState<Due[] | null>(null);
  const [uncalc, setUncalc] = useState(false); // данные для расчета абонементного долга не загрузились: сумма не показывается (#701)
  const [missing, setMissing] = useState<string[]>([]); // разделы, чьи данные не загрузились: список долгов неполный (#692)
  const [error, setError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  // после записи платежа список обновляется на месте: старый список остается на экране, чтобы страница не сжималась и не прыгала к началу
  const [refreshing, setRefreshing] = useState(false);

  // ответ устаревшей загрузки (сменили игрока, нажали «Повторить», записали платеж) не применяется
  useEffect(() => {
    let alive = true;
    void loadDues(player, nextDue).then(d => { if (!alive) return; setDues(d.dues); setMissing(d.missing); setUncalc(d.uncalc); setRefreshing(false); }).catch(e => { if (!alive) return; setError(errMsg(e)); setRefreshing(false); });
    return () => { alive = false; };
  }, [player, reload, nextDue]);

  if (error) return <Failure title={tr('Не удалось загрузить долги игрока')} text={coachError(error)} embedded={embedded} onRetry={() => { setError(null); setDues(null); setReload(n => n + 1); }} />;
  const sum = dueSubtotal(dues ?? [], uncalc, missing);
  const Wrap = embedded ? 'div' : 'main';
  return (
    <Wrap className={embedded ? undefined : 'page'}>
      {!embedded && onBack && <BackNav onBack={onBack} />}
      {!embedded && <h1 style={{ overflowWrap: 'anywhere' }}>{player.full_name}</h1>}
      {jumps && dues && (
        <>
          <p className="ks-label">{tr('Перейти к оплате')}</p>
          <div className="two">
            {JUMPS.filter(j => j.section === SECTIONS[0] || dues.some(d => d.section === j.section)).map(j => ( // «Абонемент» всегда, остальные только при наличии раздела
              <button type="button" key={j.label} className="ks-btn secondary" onClick={() => document.querySelector(`[data-sec="${j.section}"]`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>{tr(j.label)}</button>
            ))}
          </div>
        </>
      )}
      <p className="muted">{embedded ? '' : `${player.groups?.name ?? tr('без группы')}`}{dues ? `${embedded ? '' : ' · '}${tr('к оплате: {sum}', { sum: sum === null ? tr('не рассчитано') : gel(sum) })}${missing.length ? tr(' (неполно)') : ''}` : ''}</p>
      {dues && uncalc && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Абонемент: не рассчитано')}</b>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Не удалось загрузить данные, необходимые для расчета задолженности. Сумма долга временно недоступна.')}</p>
          <button type="button" className="ks-btn secondary" disabled={refreshing} onClick={() => { setRefreshing(true); setReload(n => n + 1); }}>{refreshing ? tr('Загружаю…') : tr('Повторить загрузку')}</button>
        </div>
      )}
      {dues && missing.length > 0 && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Список долгов неполный')}</b>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Не удалось загрузить: {list}.', { list: missing.join(', ') })}</p>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Отсутствие раздела не значит, что долга нет.')}</p>
          <button type="button" className="ks-btn secondary" disabled={refreshing} onClick={() => { setRefreshing(true); setReload(n => n + 1); }}>{refreshing ? tr('Загружаю…') : tr('Повторить')}</button>
        </div>
      )}
      {msg && <p className="ks-ok">{msg}</p>}
      {dues && missing.length === 0 && !uncalc && dues.length > 0 && !dues.some(d => !d.advance) && <p className="muted">{tr('Долгов нет. Ниже можно принять оплату вперед.')}</p>}
      {!dues ? <Loading /> : dues.length === 0 ? (missing.length > 0 || uncalc ? null : (
        <EmptyState icon="users" title={tr('Долгов нет')} text={tr('По абонементу, экипировке, занятиям, сборам, взносам матчей и событий и мероприятиям все оплачено.')} />
      )) : (
        SECTIONS.filter(s => dues.some(d => d.section === s)).map(s => (
          <section key={s} data-sec={s}>
            <h2 className="ks-sub">{tr(s)}</h2>
            {dues.filter(d => d.section === s).map(d => (
              <DueCard key={d.key} due={d} who={player.full_name} playerId={player.id} sharedMethod={sharedMethod} open={openKey === d.key} onOpen={() => setOpenKey(openKey === d.key ? null : d.key)} locked={refreshing} onPaid={dup => { setOpenKey(null); setMsg(dup ? (d.kind === 'camp' ? campPaymentDuplicateNote() : d.kind === 'match' || d.kind === 'event' || d.kind === 'club_event' ? duplicateFeePayNote() : DUPLICATE_PAYMENT_NOTE) : tr('Платеж записан.')); setRefreshing(true); setReload(n => n + 1); }} onClosed={text => { setOpenKey(null); setMsg(text); setRefreshing(true); setReload(n => n + 1); }} />
            ))}
          </section>
        ))
      )}
    </Wrap>
  );
}
