import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { currentUserId } from '../lib/auth';
import { userError } from '../lib/userError';
import { Avatar, EmptyState, Pill, type Tone } from '../ui/components';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { useConfirm } from '../ui/ConfirmSheet';
import { loadMyLinkRequests, loadPendingConsents } from '../lib/linkRequests';
import { loadMyChildren } from '../lib/myChildren';
import { tr } from '../i18n';

export interface Req { id: string; status: 'pending' | 'approved' | 'rejected'; player_id?: string | null; players: { full_name: string } | null }

// Фактический доступ к ребенку по подтвержденному запросу (#761): текст берется из него, а не из одного статуса
type Access = 'visible' | 'consent' | 'missing' | 'unknown';

// Статус и пояснение показываем только те, что следуют из самого статуса: сроков не обещаем, причин отказа не знаем.
export const STATUS: Record<Req['status'], { label: string; tone: Tone; text: string }> = {
  pending: { label: tr('Ждет подтверждения'), tone: 'warning', text: tr('Администратор клуба проверит запрос. Пока ждете, приложением можно пользоваться: ребенок появится на вкладке «Ребенок» после подтверждения.') },
  approved: { label: tr('Подтверждено'), tone: 'success', text: tr('Запрос подтвержден.') }, // подробный текст зависит от фактического доступа: ACCESS_TEXT
  rejected: { label: tr('Отклонено'), tone: 'danger', text: tr('Можно попробовать снова или спросить администратора клуба.') },
};

const ACCESS_TEXT: Record<Access, string> = {
  visible: tr('Ребенок привязан и виден на вкладке «Ребенок».'),
  consent: tr('Запрос подтвержден. Осталось принять согласие, после этого ребенок появится на вкладке «Ребенок».'),
  missing: tr('Сейчас ребенок не отображается в вашем списке. Если это неожиданно, напишите администратору клуба.'),
  unknown: tr('Не удалось проверить, виден ли ребенок. Нажмите «Проверить снова».'),
};

// Сообщения по ответам функций cancel_link / retry_link (см. db/migrations/0017_link_cancel_retry.sql)
const actionKnown = (m: string): string | null =>
  m.includes('link request limit')
    ? tr('Слишком много запросов и отмен за час. Попробуйте позже.')
    : m.includes('retry too soon')
    ? tr('Повторить можно не раньше чем через сутки после отказа.')
    : m.includes('too many pending')
      ? tr('Слишком много неподтвержденных запросов. Дождитесь ответа администратора.')
      : m.includes('already decided') || m.includes('not rejected')
        ? tr('Запрос уже обработан администратором. Список обновлен.')
        : m.includes('consent required')
          ? tr('Для повторного запроса нужно действующее согласие. Обратитесь к администратору клуба.')
          : m.includes('Could not find the function') || m.includes('schema cache')
            ? tr('Это действие пока недоступно.')
            : null;
const actionError = (e: unknown) => userError(e, actionKnown);

// Запросы родителя на привязку ребенка и их статусы. Можно отменить неподтвержденный запрос и повторить отклоненный.
export default function LinkStatus({ onBack }: { onBack: () => void }) {
  const { ask, dialog: confirmDialog } = useConfirm();
  const [reqs, setReqs] = useState<Req[] | null>(null);
  const [access, setAccess] = useState<{ kids: { id: string; name: string }[]; pending: { id: string; name: string }[] } | null>(null); // null: доступ проверить не удалось
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [checkState, setCheckState] = useState<'idle' | 'checking' | 'checked'>('idle');
  const [refreshFailed, setRefreshFailed] = useState(false);
  const recheckRequested = useRef(false);
  const loadedFor = useRef<string | null>(null);
  const checking = checkState === 'checking';
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const cardsRef = useRef(new Map<string, HTMLElement>());
  const focusRequest = useRef<string | null>(null);
  // При переходе из основного списка в историю или обратно сохраняем клавиатурный фокус.
  // Если пользователь сам перешел к другому элементу, его выбор не меняем.
  useLayoutEffect(() => {
    if (focusRequest.current === null) return;
    const id = focusRequest.current;
    focusRequest.current = null;
    if (document.activeElement === document.body) (cardsRef.current.get(id) ?? titleRef.current)?.focus();
  }, [reqs, access]);
  const rememberFocus = (id: string) => {
    focusRequest.current = cardsRef.current.get(id)?.contains(document.activeElement) ? id : null;
  };
  const [busyId, setBusyId] = useState<string | null>(null);
  const checkAgain = (id: string) => {
    if (recheckRequested.current || busyId) return;
    rememberFocus(id);
    setHistoryOpen(true); // результат на виду, даже если запрос после проверки уйдет в историю
    recheckRequested.current = true;
    setCheckState('checking');
    setReload(n => n + 1);
  };
  const [notice, setNotice] = useState<{ id: string; text: string } | null>(null);
  const askCancel = async (id: string) => {
    if (!(await ask({ title: tr('Отменить запрос?'), note: tr('Ребенок снова появится в поиске.'), confirmLabel: tr('Отменить запрос'), danger: true }))) return;
    await act(id, 'cancel_link');
  };

  useEffect(() => {
    let cancelled = false; // ответ устаревшей загрузки не применяется
    const isRecheck = recheckRequested.current;
    let canKeepHistory = false;
    const fail = (text: string) => {
      if (isRecheck && canKeepHistory) {
        // Не скрываем уже показанную историю при сбое повторной проверки, но не выдаем ее за свежую.
        setAccess(null);
        setRefreshFailed(true);
      } else setError(text);
    };
    void (async () => {
      try {
        const who = await currentUserId();
        if (cancelled) return;
        if (who.error !== undefined) return fail(who.error);
        const me = who.id;
        canKeepHistory = loadedFor.current === me;
        const r = await loadMyLinkRequests(me); // имя ребенка из my_link_requests() (0217): до подтверждения родитель не видит строку players
        if (cancelled) return;
        if (r.error) return fail(actionError(r.error));
        const list = r.reqs ?? [];
        // фактический доступ нужен только для подтвержденных запросов; сбой проверки не блокирует список статусов (#761)
        let acc: typeof access = null;
        if (list.some(x => x.status === 'approved')) {
          const [ch, pc] = await Promise.all([loadMyChildren(), loadPendingConsents()]);
          if (cancelled) return;
          if (!ch.error && !pc.error) acc = { kids: (ch.kids ?? []).map(k => ({ id: k.player_id, name: k.full_name ?? '' })), pending: pc.items.map(k => ({ id: k.player_id, name: k.full_name ?? '' })) };
        }
        loadedFor.current = me;
        setAccess(acc);
        setReqs(list);
        setRefreshFailed(false);
      } catch (e) {
        if (!cancelled) fail(actionError(e)); // отказ загрузки не остается необработанным
      } finally {
        if (!cancelled && isRecheck) {
          recheckRequested.current = false;
          setCheckState('checked');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [reload]);

  const accessOf = (r: Req): Access => {
    if (!access) return 'unknown';
    const same = (x: { id: string; name: string }) => (r.player_id ? x.id === r.player_id : x.name === (r.players?.full_name ?? ''));
    return access.kids.some(same) ? 'visible' : access.pending.some(same) ? 'consent' : 'missing';
  };

  const act = async (id: string, fn: 'cancel_link' | 'retry_link') => {
    if (fn === 'retry_link') { rememberFocus(id); setHistoryOpen(true); }
    setBusyId(id);
    setNotice(null);
    setCheckState('idle');
    try {
      const r = await supabase.rpc(fn, { r: id });
      if (r.error) setNotice({ id, text: actionError(r.error) });
    } catch (e) {
      setNotice({ id, text: actionError(e) });
    } finally {
      setBusyId(null);
      setReload(n => n + 1);
    }
  };

  if (error) return <Failure title={tr('Не удалось загрузить запросы')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={<BackNav onBack={onBack} managed />} />;
  if (!reqs) return <Loading />;

  const history: Req[] = [];
  const active: Req[] = [];
  for (const r of reqs) {
    const acc = r.status === 'approved' ? accessOf(r) : null;
    // Только успешно проверенные завершенные запросы. При сбое сохраняем все
    // устаревшие строки на виду, не выдавая их за свежий результат.
    if (!refreshFailed && (r.status === 'rejected' || acc === 'visible' || acc === 'missing')) history.push(r);
    else active.push(r);
  }
  const historyBusy = checking || history.some(r => r.id === busyId);
  const historyExpanded = historyOpen || historyBusy;
  const renderReq = (r: Req) => {
    const s = STATUS[r.status];
    const name = r.players?.full_name ?? tr('Игрок');
    const busy = busyId === r.id || checking || refreshFailed;
    const acc = r.status === 'approved' ? accessOf(r) : null;
    return (
      <article className="ks-card" key={r.id} tabIndex={-1} aria-label={name}
        ref={el => { if (el) cardsRef.current.set(r.id, el); else cardsRef.current.delete(r.id); }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <Avatar name={name} />
          <span className="ks-row-main">
            <span className="ks-row-title">{name}</span>
            <span className="ks-row-sub">
              <Pill tone={acc && (checking || acc !== 'visible') ? 'neutral' : s.tone} dot>{acc ? tr('Запрос подтвержден') : s.label}</Pill>
            </span>
            {acc ? (
              <span className="ks-row-sub" role="status">
                {checking ? tr('Проверяю текущую привязку…') : <>
                  {checkState === 'checked' && <b>{tr('Результат проверки:')} </b>}
                  {ACCESS_TEXT[acc]}
                </>}
              </span>
            ) : <span className="ks-row-sub">{s.text}</span>}
          </span>
        </div>
        {notice?.id === r.id && <p className="error" role="alert">{notice.text}</p>}
        {r.status === 'pending' &&
          <button type="button" className="ks-btn secondary" style={{ marginTop: 10 }} disabled={busy} onClick={() => void askCancel(r.id)}>{tr('Отменить запрос')}</button>
        }
        {(acc === 'missing' || acc === 'unknown') &&
          <button type="button" className="ks-btn secondary" style={{ marginTop: 10 }} disabled={checking || busyId !== null} onClick={() => checkAgain(r.id)}>{checking ? tr('Проверяю…') : tr('Проверить снова')}</button>
        }
        {r.status === 'rejected' && (
          <button type="button" className="ks-btn secondary" style={{ marginTop: 10 }} disabled={busy} onClick={() => void act(r.id, 'retry_link')}>{tr('Попробовать снова')}</button>
        )}
      </article>
    );
  };

  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1 ref={titleRef} tabIndex={-1}>{tr('Статус привязки')}</h1>
      {refreshFailed && <p className="error" role="alert">{tr('Не удалось обновить список запросов. Показана история последней успешной загрузки.')}</p>}
      {reqs.length === 0 ? (
        <EmptyState icon="users" title={tr('Запросов пока нет')} text={tr('Найдите ребенка и отправьте запрос на привязку.')} />
      ) : (
        <>
          {active.length ? active.map(renderReq) : <p className="ks-muted">{tr('Активных запросов нет.')}</p>}
          {history.length > 0 && <>
            <button type="button" className="ks-btn secondary" style={{ width: '100%', marginBottom: 8 }} aria-expanded={historyExpanded} aria-controls={historyId}
              disabled={historyBusy} onClick={() => setHistoryOpen(open => !open)}>
              {tr('История запросов ({n})', { n: history.length })} <span aria-hidden="true">{historyExpanded ? '▴' : '▾'}</span>
            </button>
            <div id={historyId} hidden={!historyExpanded}>
              {historyExpanded && history.map(renderReq)}
            </div>
          </>}
        </>
      )}
      {confirmDialog}
    </main>
  );
}
