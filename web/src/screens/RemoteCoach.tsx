import { useCallback, useEffect, useRef, useState } from 'react';
import { ADMIN_CHAT } from '../lib/clubInfo';
import { CONSENT_VERSIONS } from '../lib/consent';
import { newFeeKey } from '../lib/feePay';
import { hwRpc } from '../lib/homework';
import { loadRemoteState, remoteError, tbilisiDate, videosLeft, type RemoteOffer, type RemoteState, type RemoteView } from '../lib/remoteCoach';
import { useDirtyGuard, useNav, useSubEntry } from '../nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { EmptyState, Pill } from '../ui/components';
import { BackNav } from '../ui/nav';
import HomeworkFamily from './HomeworkFamily';
import { Failure, Loading } from './Message';
import PaymentInfo from './PaymentInfo';
import Privacy from './Privacy';
import { lang, tr } from '../i18n';
import './Homework.css';

// «Тренер онлайн»: подписка для детей не из клуба (Issue #265, второй этап). Вложенные экраны — записи стека.
// Данные не кэшируются между открытиями: на общем телефоне чужой ребенок не должен мелькнуть.

/** Состояние подписки для входа в «О клубе»; active=false: не спрашивать (аккаунт ребенка, открыт другой экран). */
export function useRemoteEntry(active: boolean): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void loadRemoteState().then(s => { if (live) setOn(Boolean(s && (s.offer || s.members.length))); });
    return () => { live = false; };
  }, [active]);
  return on;
}

export default function RemoteCoach({ onBack }: { onBack: () => void }) {
  const nav = useNav();
  const applying = Boolean(useSubEntry('rc.apply'));
  const policy = Boolean(useSubEntry('policy'));
  const homework = useSubEntry('rc.homework')?.params.pid;
  const [data, setData] = useState<RemoteState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const s = await hwRpc<RemoteState>('remote_state');
      if (mine === seq.current) { setData(s); setError(null); }
    } catch (e) {
      if (mine === seq.current) setError(remoteError(e));
    }
  }, []);
  // и при возврате из заданий: число оставшихся видео могло измениться
  useEffect(() => {
    if (!homework) void load();
    return () => { seq.current++; };
  }, [load, homework]);

  if (homework) return <HomeworkFamily key={homework} playerId={homework} onBack={() => nav.back()} />;
  const back = <BackNav onBack={applying ? () => nav.back() : onBack} managed />;
  if (error && !data) return <Failure title={tr('Не удалось загрузить подписку')} text={error} back={back} onRetry={() => { setError(null); void load(); }} />;
  if (!data) return <>{back}<Loading title={tr('Тренер онлайн')} /></>;

  if (applying) {
    return (
      <>
        {policy && <main className="page"><Privacy onBack={() => nav.back()} /></main>}
        {/* форма остается смонтированной под политикой: введенное не теряется */}
        <main className="page hw-page" style={policy ? { display: 'none' } : undefined}>
          {!policy && back}
          {data.offer
            ? <Apply offer={data.offer} onSent={async () => { await load(); nav.back(); }} />
            : <EmptyState icon="alert" title={tr('Подписка сейчас не продается.')} />}
        </main>
      </>
    );
  }
  const unpaid = data.members.some(m => m.state !== 'active' || (data.offer && m.paid_until === m.ends_at));
  return (
    <main className="page hw-page">
      {back}
      <h1>{tr('Тренер онлайн')}</h1>
      <p className="muted">{tr('Для детей, которые не занимаются в клубе')}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="hw-list">{data.members.map(m => <Member key={m.member_id} m={m} offer={data.offer} reload={load} />)}</div>
      {data.offer && <Offer offer={data.offer} />}
      {data.offer && (
        <button type="button" className={`ks-btn${data.members.length ? ' secondary' : ''}`} onClick={() => nav.push('rc.apply')}>
          {data.members.length ? tr('Добавить еще одного ребенка') : tr('Оставить заявку')}
        </button>
      )}
      {!data.offer && !data.members.length && <EmptyState icon="calendar" title={tr('Подписка сейчас не продается.')} />}
      {data.offer && unpaid && data.members.length > 0 && (
        <>
          <h2>{tr('Как оплатить')}</h2>
          <p>{tr('Переведите {price} ₾ по реквизитам и пришлите чек администратору. В сообщении укажите имя ребенка.', { price: data.offer.price })}</p>
          <a className="ks-btn" href={ADMIN_CHAT} target="_blank" rel="noreferrer">{tr('Отправить чек администратору')}</a>
          <PaymentInfo />
        </>
      )}
    </main>
  );
}

function Offer({ offer }: { offer: RemoteOffer }) {
  return (
    <section className="ks-card" style={{ marginBottom: 12 }}>
      <h2>{tr('{price} ₾ за месяц', { price: offer.price })}</h2>
      <ul className="ks-checks">
        <li>{tr('Видеоуроки и задания по уровням')}</li>
        <li>{tr('Видео на проверку за месяц: {n}', { n: offer.video_limit })}</li>
        <li>{tr('Тренер отвечает на видео в течение {n} ч', { n: offer.reply_hours })}</li>
        <li>{tr('Месяц начинается в день, когда клуб подтвердит оплату')}</li>
        <li>{tr('Деньги сами не списываются: следующий месяц вы оплачиваете отдельно')}</li>
      </ul>
    </section>
  );
}

function Member({ m, offer, reload }: { m: RemoteView; offer: RemoteOffer | null; reload: () => Promise<void> }) {
  const nav = useNav();
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = m.state === 'waiting';
  const remove = async () => {
    if (!(await ask({
      title: waiting ? tr('Удалить заявку?') : tr('Убрать ребенка из подписки?'), lines: [[tr('Ребенок'), m.name]],
      note: waiting ? tr('Данные ребенка будут удалены. Если вы уже перевели деньги, сначала напишите администратору.') : tr('Все видео будут удалены, задания и ответы тренера перестанут открываться.'),
      confirmLabel: tr('Удалить'), danger: true,
    }))) return;
    setBusy(true);
    setError(null);
    try {
      await hwRpc('remote_leave', { p_member: m.member_id });
      await reload();
    } catch (e) {
      setError(remoteError(e));
    }
    setBusy(false);
  };
  return (
    <section className="ks-card" aria-label={m.name}>
      <div className="row">
        <h2 style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{m.name}</h2>
        {waiting ? <Pill tone="warning">{tr('Ждет оплаты')}</Pill> : m.state === 'active' ? <Pill tone="success">{tr('Активна')}</Pill> : <Pill>{tr('Закончилась')}</Pill>}
      </div>
      {waiting && <p>{offer ? tr('Заявка отправлена. Задания откроются, когда администратор подтвердит оплату.') : tr('Заявка отправлена, но подписка сейчас не продается. Напишите администратору.')}</p>}
      {m.state === 'active' && (
        <>
          <p>{tr('Осталось видео: {n} из {total}', { n: videosLeft(m), total: m.video_limit ?? 0 })}</p>
          {m.paid_until && <p className="muted">{tr('Оплачено до {date}', { date: tbilisiDate(m.paid_until) })}</p>}
        </>
      )}
      {m.state === 'ended' && <p>{tr('Ответы тренера сохранились. Новые уроки и отправка видео откроются после оплаты.')}</p>}
      {!waiting && <button type="button" className="ks-btn" onClick={() => nav.push('rc.homework', { pid: m.player_id })}>{tr('Открыть задания')}</button>}
      {m.state !== 'active' && <button type="button" className="ks-btn sm danger" style={{ marginTop: 8 }} disabled={busy} onClick={() => void remove()}>{waiting ? tr('Удалить заявку') : tr('Убрать ребенка')}</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {dialog}
    </section>
  );
}

function Apply({ offer, onSent }: { offer: RemoteOffer; onSent: () => Promise<void> }) {
  const nav = useNav();
  const [name, setName] = useState('');
  const [year, setYear] = useState('');
  const [about, setAbout] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [req] = useState(newFeeKey); // один ключ на форму: повтор после потери связи не создает вторую заявку
  useDirtyGuard(!sent && Boolean(name.trim() || year || about.trim()));
  const send = async () => {
    if (busy) return;
    if (name.trim().length < 3) return setError(remoteError('bad name'));
    if (!/^\d{4}$/.test(year)) return setError(remoteError('bad year'));
    if (!agreed) return setError(remoteError('consent required'));
    setBusy(true);
    setError(null);
    try {
      await hwRpc('remote_apply', { p_req: req, p_name: name.trim(), p_year: Number(year), p_about: about.trim(), p_consent: CONSENT_VERSIONS[lang()] });
      setSent(true);
      await onSent();
    } catch (e) {
      setError(remoteError(e));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={e => { e.preventDefault(); void send(); }}>
      <h1>{tr('Заявка на подписку')}</h1>
      <p className="muted">{tr('{price} ₾ за месяц', { price: offer.price })}. {tr('Реквизиты для оплаты покажем после заявки.')}</p>
      <label className="ks-field-label" htmlFor="rc-name">{tr('Имя и фамилия ребенка')}</label>
      <input id="rc-name" className="ks-input" value={name} maxLength={80} autoComplete="off" onChange={e => setName(e.target.value)} />
      <label className="ks-field-label" htmlFor="rc-year">{tr('Год рождения')}</label>
      <input id="rc-year" className="ks-input" value={year} inputMode="numeric" maxLength={4} autoComplete="off" onChange={e => setYear(e.target.value.replace(/\D/g, ''))} />
      <ExpandableTextarea label={tr('О ребенке: опыт, позиция, что хочется улучшить (необязательно)')} value={about} onChange={setAbout} rows={3} maxLength={500} readOnly={busy} />
      <label className="check agree">
        <input type="checkbox" checked={agreed} disabled={busy} onChange={e => setAgreed(e.target.checked)} aria-label={tr('Согласие на обработку данных ребенка')} />
        <span>
          {tr('Я родитель или законный представитель, соглашаюсь с')}{' '}
          <button type="button" className="link-btn" onClick={() => nav.push('policy')}>{tr('правилами обработки персональных данных')}</button>
          {' '}{tr('и даю согласие на обработку данных ребенка.')}
        </span>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="ks-btn" style={{ marginTop: 12 }} disabled={busy}>{busy ? tr('Отправляю…') : tr('Отправить заявку')}</button>
    </form>
  );
}
