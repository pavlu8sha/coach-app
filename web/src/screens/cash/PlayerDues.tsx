import { useEffect, useMemo, useState } from 'react';
import { coachError, errMsg } from '../../lib/coach';
import { useCashAuthorization } from '../../lib/cashMutationScope';
import { DUPLICATE_PAYMENT_NOTE } from '../../lib/paymentAdd';
import { duplicateFeePayNote } from '../../lib/feePay';
import { campPaymentDuplicateNote } from '../../lib/campPay';
import { useClubSettings } from '../../lib/clubSettings';
import { nextMonthDueFor } from '../../lib/nextMonth';
import { loadDues, dueSubtotal, dayOf, SECTIONS, type Due, type Pl } from '../../lib/cashDues';
import { REMOTE_STATUS } from '../../lib/remoteCash';
import { EmptyState } from '../../ui/components';
import { BackNav } from '../../ui/nav';
import { Failure, Loading } from '../Message';
import { formatGroupedClubAmount as gel } from '../../lib/currency';
import { tr } from '../../i18n';
import { DueCard } from './DueCard';

const JUMPS = [
  { label: 'Абонемент', section: 'Абонемент' }, { label: 'Экипировка', section: 'Экипировка' },
  { label: 'Индивидуальные', section: 'Индивидуальные и вратари' }, { label: 'Дополнительные', section: 'Дополнительные тренировки' },
  { label: 'Сборы', section: 'Сборы' }, { label: 'Матчи', section: 'Взносы матчей' }, { label: 'События', section: 'Взносы событий' }, { label: 'Мероприятия', section: 'Мероприятия' },
  { label: 'Доп. посещения', section: 'Доп. посещения' }, { label: 'За визит', section: 'Оплата за визит' },
];
export function PlayerDues({ player, onBack, embedded = false, sharedMethod, jumps = false, discounts = true }: { player: Pl; onBack?: () => void; embedded?: boolean; sharedMethod?: string; jumps?: boolean; discounts?: boolean }) {
  // One Tbilisi civil day drives both the debt month and next-month threshold.
  const settings = useClubSettings().values;
  const snapshotNow = new Date();
  const civilDay = dayOf(snapshotNow.toISOString());
  const nextDue = nextMonthDueFor(settings, new Date(civilDay + 'T12:00:00'));
  const playerKey = JSON.stringify([player.id, player.group_id, player.status, player.groups?.name, player.groups?.has_subscription]);
  const { capture: ownerCapture } = useCashAuthorization(playerKey);
  // Retry identity belongs to the verified actor/player, not a report revision or a mounted card.
  const { capture: retryOwner } = useCashAuthorization(player.id);
  const retryKeys = useMemo(() => new Map<string, { sig: string; key: string }>(), [retryOwner]);
  const [reload, setReload] = useState(0);
  const { start: readStart, capture: readCapture } = useCashAuthorization(JSON.stringify([playerKey, reload, civilDay, nextDue]));
  const [report, setReport] = useState<{ playerKey: string; owner: typeof ownerCapture; reload: number; civilDay: string; nextDue: boolean; dues: Due[]; missing: string[]; uncalc: boolean; closed?: string } | null>(null);
  const ownReport = report?.playerKey === playerKey && report.owner === ownerCapture ? report : null;
  const reportCurrent = ownReport?.reload === reload && ownReport.civilDay === civilDay && ownReport.nextDue === nextDue;
  // Old same-player rows may hold layout during refresh, not show a total or permit payment.
  const dues = ownReport?.dues ?? null;
  const missing = ownReport?.missing ?? [];
  const uncalc = ownReport?.uncalc ?? false;
  const refreshing = !!ownReport && !reportCurrent;
  const [failure, setFailure] = useState<{ playerKey: string; owner: typeof ownerCapture; reload: number; civilDay: string; nextDue: boolean; error: string } | null>(null);
  const error = failure?.playerKey === playerKey && failure.owner === ownerCapture && failure.reload === reload && failure.civilDay === civilDay && failure.nextDue === nextDue ? failure.error : null;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [stale, setStale] = useState<string | null>(null); // отказ базы, после которого данные перечитаны
  const retry = () => { setOpenKey(null); setReload(n => n + 1); };

  useEffect(() => {
    let alive = true;
    const current = readCapture();
    if (!current()) return;
    void readStart().then(auth => loadDues(player, nextDue, auth, snapshotNow)).then(d => {
      if (!alive || !current()) return;
      setReport({ playerKey, owner: ownerCapture, reload, civilDay, nextDue, ...d });
    }).catch(e => {
      if (!alive || !current()) return;
      setFailure({ playerKey, owner: ownerCapture, reload, civilDay, nextDue, error: errMsg(e) });
    });
    return () => { alive = false; };
  }, [playerKey, reload, civilDay, nextDue, ownerCapture, readCapture, readStart]);

  if (error) return <Failure title={tr('Не удалось загрузить долги игрока')} text={coachError(error)} embedded={embedded} onRetry={retry} />;
  const sum = reportCurrent && dues ? dueSubtotal(dues, uncalc, missing) : null;
  const Wrap = embedded ? 'div' : 'main';
  const remote = player.status === REMOTE_STATUS;
  return (
    <Wrap className={embedded ? undefined : 'page'}>
      {!embedded && onBack && <BackNav onBack={onBack} />}
      {!embedded && <h1 style={{ overflowWrap: 'anywhere' }}>{player.full_name}</h1>}
      {jumps && !remote && dues && (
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
          <button type="button" className="ks-btn secondary" disabled={refreshing} onClick={retry}>{refreshing ? tr('Загружаю…') : tr('Повторить загрузку')}</button>
        </div>
      )}
      {dues && missing.length > 0 && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Список долгов неполный')}</b>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Не удалось загрузить: {list}.', { list: missing.join(', ') })}</p>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Отсутствие раздела не значит, что долга нет.')}</p>
          <button type="button" className="ks-btn secondary" disabled={refreshing} onClick={retry}>{refreshing ? tr('Загружаю…') : tr('Повторить')}</button>
        </div>
      )}
      {msg && <p className="ks-ok">{msg}</p>}
      {stale && <p className="error" role="alert">{stale}</p>}
      {reportCurrent && dues && missing.length === 0 && !uncalc && !remote && dues.length > 0 && !dues.some(d => !d.advance) && <p className="muted">{tr('Долгов нет. Ниже можно принять оплату вперед.')}</p>}
      {!dues ? <Loading /> : dues.length === 0 ? (!reportCurrent || missing.length > 0 || uncalc ? null : ownReport?.closed ? (
        <EmptyState icon="calendar" title={tr('Оплату записать нельзя')} text={ownReport.closed} />
      ) : (
        <EmptyState icon="users" title={tr('Долгов нет')} text={tr('По абонементу, экипировке, занятиям, сборам, взносам матчей и событий и мероприятиям все оплачено.')} />
      )) : (
        SECTIONS.filter(s => dues.some(d => d.section === s)).map(s => (
          <section key={s} data-sec={s}>
            <h2 className="ks-sub">{tr(s)}</h2>
            {dues.filter(d => d.section === s).map(d => (
              <DueCard key={JSON.stringify([playerKey, d.key, d.due, d.paid, reload, civilDay, nextDue])} due={d} discounts={discounts} who={player.full_name} playerId={player.id} sharedMethod={sharedMethod} open={openKey === d.key} onOpen={() => { setStale(null); setOpenKey(openKey === d.key ? null : d.key); }} retryKeys={retryKeys} locked={!reportCurrent} revision={JSON.stringify([reload, civilDay, nextDue])} onPaid={dup => { setOpenKey(null); setStale(null); setMsg(dup ? (d.kind === 'camp' ? campPaymentDuplicateNote() : d.kind === 'match' || d.kind === 'event' || d.kind === 'club_event' || d.kind === 'remote' ? duplicateFeePayNote() : tr(DUPLICATE_PAYMENT_NOTE)) : tr('Платеж записан.')); setReload(n => n + 1); }} onClosed={text => { setOpenKey(null); setStale(null); setMsg(text); setReload(n => n + 1); }} onStale={text => { setOpenKey(null); setMsg(null); setStale(text); setReload(n => n + 1); }} />
            ))}
          </section>
        ))
      )}
    </Wrap>
  );
}

