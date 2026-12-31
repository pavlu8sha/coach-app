import { useCallback, useEffect, useRef, useState } from 'react';
import { consentFor } from '../lib/consent';
import { useClub, useClubContent } from '../lib/clubProfile';
import ClubTextPending from '../ui/ClubTextPending';
import { useNav, useNavState, useSubEntry } from '../nav';
import Privacy from './Privacy';
import { supabase } from '../lib/supabase';
import { userError } from '../lib/userError';
import { EmptyState, ListRow, Pill, searchFocusProps } from '../ui/components';
import { useMainButton } from '../ui/nav';
import { ClubLink } from '../ui/ClubLinks';
import { STATUS, type Req } from './LinkStatus';
import { loadMyLinkRequests } from '../lib/linkRequests';
import { lang, tr } from '../i18n';

interface Found { player_id: string; full_name: string; group_name: string | null }
/** Открыта ли политика поверх экрана с формой привязки (запись стека 'policy'). */
export const useLinkPolicyOpen = () => Boolean(useSubEntry('policy'));
/** Прячет остальное содержимое экрана, пока открыта политика: форма (поиск, согласие) остается смонтированной, видна только политика. */
export const HideWhen = ({ hide, children }: { hide: boolean; children: React.ReactNode }) => (
  <div style={{ display: hide ? 'none' : 'contents' }}>{children}</div>
);

// Родитель ищет ребенка по имени и отправляет запрос; связь создает администратор.
const MIN = 3; // функция поиска в базе ищет от 3 букв
const LIMIT = 5; // и отдает не больше 5 детей

// Ожидаемые ошибки базы — человеческим языком; остальное (сеть, неизвестное) переводит userError, технический текст родителю не показываем
const linkKnown = (m: string): string | null =>
  m.includes('consent') ? tr('Нужно согласие. Отметьте его ниже.')
  : m.includes('search limit') ? tr('Слишком много поисков. Подождите несколько минут и попробуйте снова.')
  : m.includes('link request limit') ? tr('Слишком много запросов и отмен за час. Попробуйте позже.')
  : m.includes('too many') ? tr('Слишком много неподтвержденных запросов. Дождитесь ответа администратора клуба.')
  : m.includes('player not found') ? tr('Этого ребенка больше нет в списке. Обновите поиск.')
  : m.includes('not authenticated') ? tr('Сессия закончилась. Закройте приложение и откройте снова.')
  : m.includes('Could not find the function') || m.includes('schema cache') ? tr('Это действие пока недоступно.')
  : null;
const linkError = (e: unknown) => userError(e, linkKnown);

// Родитель ищет ребенка по имени, выбирает его, соглашается и отправляет запрос; связь создает администратор.
export default function Link({ onApproved, onOpenStatus }: { onApproved?: () => void; onOpenStatus?: () => void }) {
  const [localQuery, setLocalQuery] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [reqs, setReqs] = useState<Req[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [staleSent, setStaleSent] = useState(false); // запрос отправлен, а список статусов обновить не удалось (#761)
  const nav = useNav();
  const linkIndex = nav.entries.findIndex(e => e.screen === 'hm.link' || (e.screen === 'p.view' && e.params?.v === 'kids'));
  // Только текст поиска и только в памяти существующей записи. Результат, выбор и согласие не переносим.
  const [linkQuery, setLinkQuery] = useNavState('lk.query', '', { entry: linkIndex });
  const [q, setQ] = linkIndex >= 0 ? [linkQuery, setLinkQuery] : [localQuery, setLocalQuery];
  const policy = Boolean(useSubEntry('policy')); // политика — запись стека: список и согласие остаются
  const [selected, setSelected] = useState<string | null>(null);
  const notified = useRef(false); // «подтверждено» сообщаем родителю экрана один раз, иначе обновление зацикливается
  const other = useClubContent() === 'other';
  const c = consentFor(useClub(), lang()); // null, пока паспорт клуба не загружен: согласие взять нельзя

  // true: список запросов обновлен. report=false: после отправки сбой не выдается за ошибку самой отправки (#761), его показывает вызывающий
  const loadReqs = useCallback(async (report = true): Promise<boolean> => {
    try {
      const me = (await supabase.auth.getUser()).data.user?.id;
      if (!me) return false;
      const r = await loadMyLinkRequests(me); // имя ребенка из my_link_requests() (0217), до подтверждения его нет в players
      if (r.error) {
        if (report) setError(linkError(r.error));
        return false;
      }
      const rows = (r.reqs ?? []) as Req[];
      setReqs(rows);
      if (!notified.current && rows.some(x => x.status === 'approved')) {
        notified.current = true;
        onApproved?.();
      }
      return true;
    } catch (e) {
      if (report) setError(linkError(e)); // отказ загрузки не остается необработанным
      return false;
    }
  }, [onApproved]);

  useEffect(() => {
    void loadReqs();
  }, [loadReqs]);

  const short = q.trim().length < MIN;

  const search = async () => {
    if (short) return;
    setError(null);
    setSelected(null);
    setBusy(true);
    try {
      const r = await supabase.rpc('search_players_for_link', { q });
      if (r.error) return setError(linkError(r.error));
      setFound((r.data ?? []) as Found[]);
    } catch (e) {
      setError(linkError(e));
    } finally {
      setBusy(false);
    }
  };

  const request = async (id: string) => {
    if (!c) return;
    setError(null);
    setStaleSent(false);
    setBusy(true);
    try {
      const r = await supabase.rpc('request_link', { p: id, consent: c.version }); // версия того языка, на котором родитель видел текст
      if (r.error) return setError(linkError(r.error));
      setFound(f => (f ?? []).filter(x => x.player_id !== id));
      setSelected(null);
      if (!(await loadReqs(false))) return setStaleSent(true); // запрос ушел, список не обновился: не открываем устаревший статус и не пугаем ошибкой отправки
      setStaleSent(false);
      onOpenStatus?.(); // показать статус только что отправленного запроса
    } catch (e) {
      setError(linkError(e));
    } finally {
      setBusy(false);
    }
  };

  const refreshAfterSend = async () => {
    setBusy(true);
    try {
      if (await loadReqs(false)) {
        setStaleSent(false);
        onOpenStatus?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const chosen = found?.find(f => f.player_id === selected) ?? null;
  // В Telegram запрос отправляет главная кнопка Telegram для выбранного ребенка; в браузере — кнопка под списком
  const native = useMainButton({ text: tr('Отправить запрос'), visible: Boolean(chosen) && agreed && Boolean(c), enabled: !busy, loading: busy, onClick: () => selected && void request(selected) });

  if (policy) return <Privacy onBack={() => nav.back()} />;

  return (
    <section className="ks-card">
      <h2>{tr('Добавить ребенка')}</h2>
      <p className="muted">{other ? tr('Введите фамилию и имя ребенка, как в списке клуба. Порядок слов не важен. Администратор клуба подтвердит, что это ваш ребенок.') : tr('Введите фамилию и имя ребенка латиницей, как в заявке клуба (например, Ivanov Max). Порядок слов не важен. Администратор клуба подтвердит, что это ваш ребенок.')}</p>
      <form
        className="search"
        onSubmit={e => {
          e.preventDefault();
          void search();
        }}
      >
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={other ? tr('Фамилия и имя') : 'Ivanov Max'} autoComplete="off" {...searchFocusProps} aria-label={tr('Фамилия или имя ребенка')} aria-describedby="link-hint" />
        <button className="ks-btn sm" disabled={busy || short}>
          {tr('Найти')}
        </button>
      </form>
      <p id="link-hint" className="muted note">{short && q.trim().length > 0 ? tr('Введите еще {n} {x}: поиск начинается от {MIN} букв.', { n: MIN - q.trim().length, x: MIN - q.trim().length === 1 ? tr('букву') : tr('буквы'), MIN }) : tr('Поиск начинается от {MIN} букв.', { MIN })}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {staleSent && (
        <div className="note" role="status">
          <p>{tr('Запрос отправлен, но список статусов пока не обновился. Повторно отправлять не нужно.')}</p>
          <button type="button" className="ks-btn secondary sm" disabled={busy} onClick={() => void refreshAfterSend()}>
            {tr('Обновить статусы')}
          </button>
        </div>
      )}
      {error && found === null && !short && (
        <button type="button" className="ks-btn secondary sm" disabled={busy} onClick={() => void search()}>
          {tr('Повторить поиск')}
        </button>
      )}
      {found && found.length === 0 && (
        <EmptyState icon="search" title={tr('Ничего не найдено')} text={other ? tr('Проверьте написание: порядок слов не важен. Ребенка, на которого уже отправлен запрос, в поиске нет: смотрите «Статус запросов». Если не получается, напишите администратору клуба.') : tr('Проверьте написание: имя и фамилию лучше вводить латиницей, порядок слов не важен. Ребенка, на которого уже отправлен запрос, в поиске нет: смотрите «Статус запросов». Если не получается, напишите администратору клуба.')} />
      )}
      {found && found.length === 0 && (
        <p className="note">
          <ClubLink kind="adminChat">{tr('Написать администратору клуба')}</ClubLink>
        </p>
      )}
      {found && found.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <p className="muted note" style={{ marginBottom: 8 }}>{tr('Выберите своего ребенка:')}</p>
          {found.map(f => (
            <ListRow
              key={f.player_id}
              avatar={f.full_name}
              title={f.full_name}
              sub={f.group_name ? [f.group_name] : []}
              selected={selected === f.player_id}
              onClick={() => setSelected(f.player_id)}
            />
          ))}
          {found.length >= LIMIT && <p className="muted note">{tr('Показаны первые {LIMIT}. Нет нужного? Введите фамилию и имя полностью.', { LIMIT })}</p>}
        </div>
      )}
      {chosen && (
        <div className="ks-consent">
          <p className="note">{tr('Запрос на привязку:')} <b>{chosen.full_name}</b></p>
          {!c ? <ClubTextPending /> : <label className="check agree">
            <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
            <span>
              {c.agree[0]}
              <button type="button" className="link-btn" onClick={() => nav.push('policy')}>
                {c.agree[1]}
              </button>
              {c.agree[2]}
            </span>
          </label>}
          {!agreed && <p className="muted note">{tr('Отметьте согласие, чтобы отправить запрос.')}</p>}
          {!native && (
            <button type="button" className="ks-btn" style={{ marginTop: 12 }} disabled={busy || !agreed || !c} onClick={() => void request(chosen.player_id)}>
              {busy ? tr('Отправляю…') : tr('Отправить запрос')}
            </button>
          )}
        </div>
      )}
      {reqs.length > 0 && onOpenStatus && (
        <div className="reqs">
          <ListRow
            title={tr('Статус запросов')}
            sub={[tr('Всего: {reqsN}', { reqsN: reqs.length }), ...(reqs.some(r => r.status === 'pending') ? [<Pill tone={STATUS.pending.tone} dot>{STATUS.pending.label}</Pill>] : [])]}
            onClick={onOpenStatus}
          />
        </div>
      )}
    </section>
  );
}
