import { TrialInbox } from './TrialJourney';
import { useState, type ReactNode } from 'react';
import { useNav, useSubEntry } from '../nav';
import { BackNav } from '../ui/nav';
import { ADMIN_CHAT } from '../lib/clubInfo';
import { ListRow, Pill } from '../ui/components';
import Link, { HideWhen, useLinkPolicyOpen } from './Link';
import { STATUS, type Req } from './LinkStatus';
import { tr } from '../i18n';

const STEPS = [tr('Найдите ребенка по фамилии и имени'), tr('Отметьте согласие на обработку данных'), tr('Дождитесь подтверждения администратора клуба')];

const Steps = ({ current }: { current: number }) => (
  <ol className="ks-card ks-steps" aria-label={tr('Шаги подключения')}>
    {STEPS.map((s, i) => (
      <li key={s} className={i < current ? 'done' : undefined} aria-current={i === current ? 'step' : undefined}>
        <span className="n" aria-hidden="true">{i < current ? '✓' : i + 1}</span>
        <span className="tx">{s}</span>
      </li>
    ))}
  </ol>
);

// Заголовок состояния: иконка, заголовок и пояснение по центру
const Head = ({ tone, title, children, icon }: { tone?: 'warning' | 'danger'; title: string; children: ReactNode; icon: ReactNode }) => (
  <div className="ks-state">
    <span className={`ks-ico${tone ? ` ${tone}` : ''}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
    </span>
    <h1>{title}</h1>
    <p className="muted">{children}</p>
  </div>
);
const I_USER = <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>;
const I_CLOCK = <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>;
const I_ALERT = <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5h.01" /></>;

const AdminLink = ({ children }: { children: string }) => (
  <a href={ADMIN_CHAT} target="_blank" rel="noreferrer">{children}</a>
);

// Родитель вошел, но ребенок не привязан: один понятный путь вместо пустых блоков.
// Новые данные не запрашиваются: запросы родителя уже загружены главной.
export default function LinkOnboarding({ reqs, onApproved, onOpenStatus, onGuest, onChangeRole, onRetry, checking = false, checks = 0 }: { reqs: Req[]; onApproved: () => void; onOpenStatus: () => void; onGuest?: () => void; onChangeRole?: () => void; onRetry?: () => void; checking?: boolean; checks?: number }) {
  const policyOpen = useLinkPolicyOpen();
  // «Проверить снова» (#761): после нажатия и завершения очередной проверки (счетчик checks вырос) сообщаем, что ребенок пока не виден
  const [clickedAt, setClickedAt] = useState<number | null>(null);
  const tried = clickedAt !== null && checks > clickedAt && !checking;
  const nav = useNav();
  const searching = Boolean(useSubEntry('hm.link')); // поиск ребенка — запись стека: «Назад» возвращает к шагам (#732)
  const openSearch = () => nav.push('hm.link');
  const waiting = reqs.filter(r => r.status === 'pending').length;
  const rejected = reqs.some(r => r.status === 'rejected');
  // подтвержденный запрос есть, а ребенка в списке нет: повторная привязка не поможет, нужно восстановить доступ
  const approvedNoAccess = waiting === 0 && reqs.some(r => r.status === 'approved');

  const statusRow = reqs.length > 0 && (
    <ListRow
      title={tr('Статус запросов')}
      sub={[tr('Всего: {reqsN}', { reqsN: reqs.length }), ...(waiting ? [<Pill tone={STATUS.pending.tone} dot>{STATUS.pending.label}</Pill>] : []), ...(rejected ? [<Pill tone={STATUS.rejected.tone} dot>{STATUS.rejected.label}</Pill>] : [])]}
      onClick={onOpenStatus}
    />
  );

  const inbox = useSubEntry('trial.inbox');
  if (inbox) return <TrialInbox />;
  const trials = <button type="button" className="ks-btn secondary" onClick={() => nav.push('trial.inbox')}>{tr('Мои заявки')}</button>;
  // Экраны ожидания возвращаются раньше обычного, где есть путь в гостя: без этой кнопки ошибочно выбравший «Родителя» застревает (#1332).
  // Только открывает штатный выбор роли: заявки, согласия и привязки не трогает.
  const roleSwitch = onChangeRole && (
    <p className="muted note" style={{ textAlign: 'center', marginTop: 16 }}>
      {tr('Выбрали роль по ошибке?')}{' '}
      <button type="button" className="link-btn" onClick={onChangeRole}>
        {tr('Сменить роль')}
      </button>
    </p>
  );

  if (waiting > 0 && !searching) {
    return (
      <main className="page">
        <Head tone="warning" title={tr('Запрос отправлен')} icon={I_CLOCK}>{tr('Как только администратор клуба его подтвердит, здесь появятся баллы ребенка. Отправлять запрос еще раз не нужно.')}</Head>
        <Steps current={2} />
        {statusRow}
        <button type="button" className="ks-btn secondary" style={{ marginTop: 12 }} onClick={openSearch}>
          {tr('Добавить другого ребенка')}
        </button>
        {trials}
        {roleSwitch}
      </main>
    );
  }

  if (approvedNoAccess && !searching) {
    return (
      <main className="page">
        <Head tone="danger" title={tr('Ребенок пока не отображается')} icon={I_ALERT}>
          {tr('Запрос подтвержден, но профиль ребенка пока не загрузился.')}{onRetry ? tr(' Нажмите «Проверить снова».') : ''} {tr('Если не помогло,')} <AdminLink>{tr('напишите администратору клуба')}</AdminLink>{tr(': он проверит доступ.')}
        </Head>
        {onRetry && (
          <>
            {tried && !checking && <p className="ks-card note" role="status">{tr('Проверили: ребенок пока не отображается.')}</p>}
            <button type="button" className="ks-btn" disabled={checking} onClick={() => { setClickedAt(checks); onRetry(); }}>
              {checking ? tr('Проверяю…') : tr('Проверить снова')}
            </button>
          </>
        )}
        {statusRow}
        <button type="button" className="ks-btn secondary" style={{ marginTop: 12 }} onClick={openSearch}>
          {tr('Найти другого ребенка')}
        </button>
        {trials}
        {roleSwitch}
      </main>
    );
  }

  if (!searching) {
    return (
      <main className="page">
        <Head title={tr('Подключите профиль ребенка')} icon={I_USER}>{tr('Расписание, баллы и матчи появятся после того, как администратор клуба подтвердит, что это ваш ребенок.')}</Head>
        <Steps current={0} />
        {rejected && (
          <p className="ks-card note" role="status">
            <Pill tone="danger" dot>{tr('Отклонено')}</Pill>
            <br />
            {tr('Прошлый запрос был отклонен. Можно попробовать снова или')} <AdminLink>{tr('написать администратору клуба')}</AdminLink>.
          </p>
        )}
        <button type="button" className="ks-btn" onClick={openSearch}>
          {tr('Найти ребенка')}
        </button>
        {statusRow && <div style={{ marginTop: 12 }}>{statusRow}</div>}
        {onGuest && (
          <p className="muted note" style={{ textAlign: 'center', marginTop: 16 }}>
            {tr('Нет ребенка в клубе?')}{' '}
            <button type="button" className="link-btn" onClick={onGuest}>
              {tr('Просто посмотреть клуб')}
            </button>
          </p>
        )}
        {trials}
      </main>
    );
  }

  return (
    <main className="page">
      <HideWhen hide={policyOpen}>
        <BackNav onBack={() => nav.back()} managed />
        <h1>{tr('Подключите профиль ребенка')}</h1>
      </HideWhen>
      <Link onApproved={onApproved} onOpenStatus={onOpenStatus} />
    </main>
  );
}
