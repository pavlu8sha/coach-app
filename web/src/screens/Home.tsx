import { useCallback, useEffect, useRef, useState } from 'react';
import { useNav, useSubEntry } from '../nav';
import { isFormerChild, loadMyChildren } from '../lib/myChildren';
import { loadMyLinkRequests, loadPendingConsents, type PendingConsent } from '../lib/linkRequests';
import FamilyUpcoming from './FamilyUpcoming';
import AttendanceSeriesCard from './AttendanceSeriesCard';
import ConsentAccept from './ConsentAccept';
import { supabase } from '../lib/supabase';
import { currentUserId } from '../lib/auth';
import { ListRow, Pill } from '../ui/components';
import { BackNav } from '../ui/nav';
import Link, { HideWhen, useLinkPolicyOpen } from './Link';
import LinkOnboarding from './LinkOnboarding';
import LinkStatus, { STATUS, type Req } from './LinkStatus';
import { Failure } from './Message';
import ChildQuarter, { loadChildQuarter } from './ChildQuarter';
import { endedQuarters, quarterLabel, todayTbilisi } from '../lib/quarter';
import { hasQuarterData } from '../lib/quarterCard';
import ParentCamps from './ParentCamps';
import ParentEvents from './ParentEvents';
import PlayerProfile from './PlayerProfile';
import HomeworkFamily, { useHomeworkForFamily } from './HomeworkFamily';
import PlayerCardImage from './PlayerCardImage';
import HomePlayerHero, { FamilyHomeSkeleton, HomePlayerHeroSkeleton } from './HomePlayerHero';
import { useHomeCards, type HomeCardData } from '../lib/homeCards';
import { errMsg } from '../lib/coach';
import { tr } from '../i18n';

interface Child {
  id: string;
  name: string;
  group: string | null;
  former: boolean;
  played: number;
  goals: number;
  quarter: string | null; // последние закончившиеся 3 месяца, если за них есть что показать (0397)
}

// Карточка ребенка: имя, группа, сыгранные матчи и вход в профиль (баллы — во вкладке «Баллы» профиля). Других детей здесь нет.
function ChildCard({ c, data, loading, onCard, onProfile, onQuarter, onHomework }: { c: Child; data?: HomeCardData; loading: boolean; onCard: () => void; onProfile: () => void; onQuarter: () => void; onHomework?: () => void }) {
  return (
    <section className="ks-home-hero-stack ks-kid" aria-label={c.name}>
      {loading ? <HomePlayerHeroSkeleton /> : <HomePlayerHero playerId={c.id} name={c.name} group={c.group} data={data} onCard={onCard} onProfile={onProfile}/>}
      <div className="ks-card">
      <dl className="ks-home-kid-stats">
        <div><dt>{tr('Сыгранные матчи')}</dt><dd>{c.played}</dd></div>
        <div><dt>{tr('Голы')}</dt><dd>{c.goals}</dd></div>
      </dl>
      <AttendanceSeriesCard playerId={c.id} embedded />
      {c.quarter && (
        <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={onQuarter} aria-label={tr('Итоги: {period}, {name}', { period: quarterLabel(c.quarter), name: c.name })}>
          {tr('Итоги: {period}', { period: quarterLabel(c.quarter) })}
        </button>
      )}
      {onHomework && (
        <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={onHomework} aria-label={tr('Домашние задания: {name}', { name: c.name })}>
          {tr('Домашние задания')}
        </button>
      )}
      </div>
    </section>
  );
}

export default function Home({ isAdmin = false, competitionInvitesEnabled = false, onKids, onGuest, onChangeRole }: { isAdmin?: boolean; competitionInvitesEnabled?: boolean; onKids?: () => void; onGuest?: () => void; onChangeRole?: () => void }) {
  const [children, setChildren] = useState<Child[] | null>(null);
  const [reqs, setReqs] = useState<Req[]>([]);
  const [pendingConsents, setPendingConsents] = useState<PendingConsent[]>([]); // подтверждено, но не принято согласие (0217)
  const [error, setError] = useState<string | null>(null);
  const [reqsError, setReqsError] = useState(false); // запросы не загрузились, а дети да: дети остаются, рядом предупреждение с повтором (#761)
  const [syncing, setSyncing] = useState(false); // идет перечитывание после «Проверить снова»
  const [checks, setChecks] = useState(0); // сколько загрузок завершено (для «Проверили: пока не отображается»)
  const [reload, setReload] = useState(0);
  const [showLink, setShowLink] = useState(false);
  const nav = useNav();
  const policyOpen = useLinkPolicyOpen();
  const addMore = Boolean(useSubEntry('hm.link')); // «Добавить еще одного ребенка» — запись стека (#732)
  const statusOpen = Boolean(useSubEntry('hm.status')); // статусы запросов — запись стека
  const campsEntry = useSubEntry('hm.camps'); // сборы родителя (#470, условие 49)
  const campsOpen = Boolean(campsEntry);
  const eventsOpen = Boolean(useSubEntry('hm.events')); // мероприятия клуба с записью (#1353)
  const profileEntry = useSubEntry('hm.profile'); // профиль выбранного ребенка (#266, П1.1)
  const cardEntry = useSubEntry('hm.card');
  const { cards, isLoading, updatePhoto } = useHomeCards((children ?? []).map(c => c.id), reload);
  const quarterEntry = useSubEntry('hm.quarter'); // итоги ребенка за 3 месяца (0397)
  const homeworkEntry = useSubEntry('hm.homework'); // домашние видеозадания выбранного ребенка (#265)
  const homework = useHomeworkForFamily();
  const wasStatus = useRef(false);
  const retry = () => {
    setError(null);
    setReload(n => n + 1);
  };
  const openStatus = () => nav.push('hm.status');
  // после просмотра статусов (и «Назад», и системной) подтянуть новых детей
  useEffect(() => {
    if (wasStatus.current && !statusOpen) setReload(n => n + 1);
    wasStatus.current = statusOpen;
  }, [statusOpen]);
  const refresh = useCallback(() => setReload(n => n + 1), []);
  // Ссылка t.me/<бот клуба>?startapp=camp_<имя> (условие 62): родителю с детьми один раз за запуск открываем сборы с этим именем
  const hasKids = Boolean(children && children.length > 0);
  // закрыть запись поиска вместе со всем, что открыто поверх нее (политика): снимается именно hm.link, а не верхний экран
  const closeSearch = useCallback(() => {
    const i = nav.entries.findIndex(e => e.screen === 'hm.link');
    if (i < 0) return;
    for (let n = nav.entries.length - i; n > 0; n--) nav.back();
  }, [nav]);
  // первый ребенок подтвержден (Link увидел одобрение), пока открыт поиск онбординга: закрываем запись, как раньше исчезал локальный поиск
  const hadKids = useRef<boolean | null>(null); // null: данные еще не загружены
  useEffect(() => {
    if (hasKids && hadKids.current === false && addMore) closeSearch();
    if (children) hadKids.current = hasKids;
  }, [hasKids, children, addMore, closeSearch]);
  // после closeSearch: оболочка может сразу открыть другой раздел (ссылка на экипировку), поиск к этому времени уже закрыт
  useEffect(() => { if (hasKids) onKids?.(); }, [hasKids, onKids]);
  // после выхода из поиска (и «Назад», и системной) подтянуть новых детей и запросы, как после статусов
  const wasLink = useRef(false);
  useEffect(() => {
    if (wasLink.current && !addMore) setReload(n => n + 1);
    wasLink.current = addMore;
  }, [addMore]);

  useEffect(() => {
    let cancelled = false; // ответ устаревшей загрузки (повтор, уход с экрана) не применяется
    void (async () => {
      setSyncing(true);
      try {
        // Администратору RLS отдает все связи, поэтому берем только свои: «Мой ребенок» — это дети текущего пользователя
        const who = await currentUserId();
        if (cancelled) return;
        if (who.error !== undefined) return setError(who.error);
        const me = who.id;
        // Запросы читаются раньше связей: если одобрение пришло между чтениями, связи уже новые, а запросы устаревшие, что безопаснее обратного (#761)
        const rq = await loadMyLinkRequests(me); // имя ребенка из my_link_requests() (0217)
        if (cancelled) return;
        let links = await loadMyChildren(); // доступ решает сервер (my_children, 0215), как RLS
        // «одобрен, а связей нет»: один контролируемый повтор чтения связей, дальше — кнопка «Проверить снова»
        if (!cancelled && !links.error && !links.kids?.length && rq.reqs?.some(r => r.status === 'approved')) links = await loadMyChildren();
        if (cancelled) return;
        if (links.error) return setError(errMsg(links.error));
        const kids = (links.kids ?? []).map(k => ({ id: k.player_id, name: k.full_name ?? '', group: k.group_name, former: isFormerChild(k) })).filter(k => k.id);
        // сбой запросов без детей не выдаем за онбординг «запросов нет»: ошибка с повтором; с детьми — предупреждение рядом с ними
        if (rq.error && !kids.length) return setError(errMsg(rq.error));
        // Серверный агрегат по каждому ребенку: не зависит от лимита PostgREST и не читает все строки на клиенте.
        // Доступ к match_players остается под RLS: чужие карточки родитель не получает.
        // Итоги за 3 месяца (0397) грузятся вместе со статистикой, чтобы кнопка не появлялась рывком; сбой оставляет главную как раньше, без кнопки
        const quarter = endedQuarters(todayTbilisi())[0] ?? null; // до 1 апреля 2027 итогов нет
        const [totals, sums, pc] = await Promise.all([
          kids.length ? supabase.rpc('parent_match_totals') : { data: [], error: null },
          quarter ? Promise.all(kids.map(k => loadChildQuarter(k.id, quarter))) : [],
          loadPendingConsents(),
        ]);
        if (cancelled) return;
        if (totals.error) return setError(errMsg(totals.error));
        const byPlayer = new Map(
          ((totals.data ?? []) as { player_id: string; played: number; goals: number }[]).map(t => [t.player_id, t] as const),
        );
        // «подтвержден, но не виден»: и когда детей нет, и когда второй ребенок ждет согласия. Сбой проверки не выдаем за «согласий нет»: ошибка с повтором
        if (pc.error) return setError(errMsg(pc.error));
        setReqs((rq.error ? [] : rq.reqs ?? []) as Req[]);
        setReqsError(Boolean(rq.error));
        setPendingConsents(pc.items);
        setChildren(
          kids.map((k, i) => {
            const t = byPlayer.get(k.id);
            return { ...k, played: t?.played ?? 0, goals: t?.goals ?? 0, quarter: hasQuarterData(sums[i]?.data) ? quarter : null };
          }),
        );
      } finally {
        if (!cancelled) { setSyncing(false); setChecks(n => n + 1); }
      }
    })();
    return () => { cancelled = true; };
  }, [reload]);

  if (error) return <Failure title={tr('Не удалось загрузить данные')} text={error} onRetry={retry} />;
  if (!children) return <FamilyHomeSkeleton title={tr('Мой ребенок')} />;
  if (statusOpen) return <LinkStatus onBack={() => nav.back()} />;
  if (cardEntry?.params.pid) {
    const child = children.find(c => c.id === cardEntry.params.pid);
    if (child && cards[child.id]) return <PlayerCardImage key={child.id} playerId={child.id} input={cards[child.id].input}
      onBack={() => nav.back()} managedBack onPhotoChange={(photo, cut) => updatePhoto(child.id, photo, cut)} />;
    if (child) return <PlayerProfile key={child.id} playerId={child.id} onBack={() => nav.back()} onPhotoChange={(photo, cut) => updatePhoto(child.id, photo, cut)} />;
  }
  if (profileEntry?.params.pid) return <PlayerProfile key={profileEntry.params.pid} playerId={profileEntry.params.pid} onBack={() => nav.back()} onPhotoChange={(photo, cut) => updatePhoto(profileEntry.params.pid!, photo, cut)} />;
  if (quarterEntry?.params.pid) return <ChildQuarter key={quarterEntry.params.pid} playerId={quarterEntry.params.pid} onBack={() => nav.back()} />;
  if (homeworkEntry?.params.pid) return <HomeworkFamily key={homeworkEntry.params.pid} playerId={homeworkEntry.params.pid} onBack={() => nav.back()} />;
  if (eventsOpen) return <ParentEvents onBack={() => nav.back()} />;
  if (campsOpen) return <ParentCamps onBack={() => nav.back()} openSlug={campsEntry?.params.open ?? null} linkCta />;

  const waiting = reqs.filter(r => r.status === 'pending').length;
  const rejected = reqs.filter(r => r.status === 'rejected').length;
  const statusRow = waiting + rejected > 0 && (
    <ListRow
      title={tr('Запросы на привязку')}
      sub={[
        ...(waiting ? [<Pill tone={STATUS.pending.tone} dot>{STATUS.pending.label}: {waiting}</Pill>] : []),
        ...(rejected ? [<Pill tone={STATUS.rejected.tone} dot>{STATUS.rejected.label}: {rejected}</Pill>] : []),
      ]}
      onClick={openStatus}
    />
  );

  if (!children.length) {
    // Администратору форма поиска ребенка не нужна: он подтверждает запросы родителей во вкладке «Запросы»
    if (isAdmin && !showLink) {
      return (
        <main className="page">
          <h1>{tr('Мой ребенок')}</h1>
          <p className="muted" style={{ marginBottom: 14 }}>{tr('У вас нет привязанных детей. Запросы родителей — во вкладке «Запросы».')}</p>
          <button className="ks-btn secondary" onClick={() => setShowLink(true)}>
            {tr('Привязать своего ребенка')}
          </button>
        </main>
      );
    }
    if (pendingConsents.length && !showLink) return <ConsentAccept items={pendingConsents} onDone={refresh} />;
    return <LinkOnboarding reqs={reqs} onApproved={refresh} onOpenStatus={openStatus} onGuest={onGuest} onChangeRole={onChangeRole} onRetry={refresh} checking={syncing} checks={checks} />;
  }
  return (
    <main className="page">
      {pendingConsents.length > 0 && !addMore && <ConsentAccept embedded items={pendingConsents} onDone={refresh} />}
      <HideWhen hide={policyOpen}>
        <h1 className="family-home-heading">{children.length > 1 ? tr('Мои дети') : tr('Мой ребенок')}</h1>
        {children.map(c => (
          <ChildCard c={c} key={c.id} data={cards[c.id]} loading={isLoading(c.id)} onCard={() => nav.push(cards[c.id] ? 'hm.card' : 'hm.profile', { pid: c.id })} onProfile={() => nav.push('hm.profile', { pid: c.id })} onQuarter={() => nav.push('hm.quarter', { pid: c.id })}
            onHomework={homework(c.id) ? () => nav.push('hm.homework', { pid: c.id }) : undefined} />
        ))}
        {!isAdmin && !addMore && <FamilyUpcoming kids={children} competitionInvitesEnabled={competitionInvitesEnabled} />}
      </HideWhen>
      {addMore ? (
        <>
          <HideWhen hide={policyOpen}><BackNav onBack={() => nav.back()} managed /></HideWhen>
          <Link onApproved={refresh} onOpenStatus={openStatus} />
        </>
      ) : (
        <>
          {reqsError && (
            <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
              <b>{tr('Не удалось загрузить запросы на привязку')}</b>
              <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Дети показаны, а статусы запросов пока недоступны.')}</p>
              <button type="button" className="ks-btn secondary" disabled={syncing} onClick={refresh}>{syncing ? tr('Загружаю…') : tr('Повторить загрузку')}</button>
            </div>
          )}
          {statusRow}
          <ListRow title={tr('Сборы')} sub={[tr('Лагеря и сборы клуба')]} onClick={() => nav.push('hm.camps')} />
          <ListRow title={tr('Мероприятия')} sub={[tr('Праздники, занятия и выезды клуба')]} onClick={() => nav.push('hm.events')} />
          <button className="ks-btn secondary" onClick={() => nav.push('hm.link')}>
            {tr('+ Добавить еще одного ребенка')}
          </button>
        </>
      )}
    </main>
  );
}
