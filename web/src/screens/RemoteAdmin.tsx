import { useRef, useState } from 'react';
import { clubDay } from '../lib/clubTime';
import { currencySign, maxAmount } from '../lib/currency';
import { newFeeKey } from '../lib/feePay';
import { hwRpc } from '../lib/homework';
import { remoteError, remoteDate, videosLeft, type RemoteAdminData, type RemoteMember, type RemoteSettings } from '../lib/remoteCoach';
import { useDirtyGuard, useNav } from '../nav';
import { ConfirmSheet, useConfirm } from '../ui/ConfirmSheet';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { EmptyState, ListRow, Pill, SwitchRow } from '../ui/components';
import { tr } from '../i18n';

// Подписка «Дистанционный тренер» для администратора (Issue #265, второй этап): условия, заявки, оплаты, тренер ученика.
const STATES: [RemoteMember['state'], string][] = [['waiting', tr('Ждут оплаты')], ['active', tr('Активные')], ['ended', tr('Закончились')]];

export function RemoteAdminList({ data, hasTasks, reload }: { data: RemoteAdminData; hasTasks: boolean; reload: () => Promise<void> }) {
  const nav = useNav();
  const s = data.settings;
  return (
    <>
      <Settings key={JSON.stringify(s)} settings={s} hasTasks={hasTasks} reload={reload} />
      {!data.members.length && <EmptyState icon="calendar" title={tr('Учеников пока нет')} text={s.enabled ? tr('Заявки родителей появятся здесь.') : tr('Заявки можно будет подать, когда вы включите подписку.')} />}
      {STATES.map(([state, title]) => {
        const items = data.members.filter(m => m.state === state);
        return items.length > 0 && (
          <section key={state}>
            <h2>{title}</h2>
            <div className="hw-list">
              {items.map(m => (
                <ListRow key={m.member_id} title={m.name} avatar={m.name}
                  sub={[
                    m.state === 'active' && m.paid_until ? tr('Оплачено до {date}', { date: remoteDate(m.paid_until) }) : tr('Заявка от {date}', { date: remoteDate(m.requested_at) }),
                    m.coach_id ? data.coaches.find(c => c.id === m.coach_id)?.name ?? tr('Тренер назначен') : tr('Тренер не назначен'),
                  ]}
                  end={m.overdue ? <Pill tone="danger">{tr('Просрочено: {n}', { n: m.overdue })}</Pill> : undefined}
                  onClick={() => nav.push('hw.student', { id: m.member_id })} />
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

function Settings({ settings, hasTasks, reload }: { settings: RemoteSettings; hasTasks: boolean; reload: () => Promise<void> }) {
  const { ask, dialog } = useConfirm();
  const [on, setOn] = useState(settings.enabled);
  const [f, setF] = useState({ price: String(settings.price ?? ''), videos: String(settings.video_limit ?? ''), hours: String(settings.reply_hours ?? '') });
  const [first] = useState(f);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = on !== settings.enabled || JSON.stringify(f) !== JSON.stringify(first);
  useDirtyGuard(dirty && !busy);
  const num = (v: string) => { const t = v.trim().replace(',', '.'); return t === '' ? null : Number(t); };
  const save = async () => {
    if (busy) return;
    const price = num(f.price), videos = num(f.videos), hours = num(f.hours);
    if ([price, videos, hours].some(n => Number.isNaN(n)) || [videos, hours].some(n => n !== null && !Number.isInteger(n))) return setError(remoteError('bad terms'));
    if (price !== null && price > maxAmount()) return setError(remoteError('bad terms'));
    if (on && [price, videos, hours].includes(null)) return setError(remoteError('terms required'));
    if (on && !(await ask({
      title: settings.enabled ? tr('Сохранить новые условия?') : tr('Включить подписку?'),
      lines: [[tr('Цена за месяц'), `${price} ${currencySign()}`], [tr('Видео за месяц'), String(videos)], [tr('Ответ тренера'), tr('{n} ч', { n: hours! })]],
      note: tr('Родители увидят эти условия в «О клубе». Уже оплаченные месяцы не изменятся.'), confirmLabel: settings.enabled ? tr('Сохранить') : tr('Включить'),
    }))) return;
    if (!on && settings.enabled && !(await ask({ title: tr('Выключить подписку?'), note: tr('Новые заявки и оплаты закроются. Оплаченные месяцы продолжат действовать.'), confirmLabel: tr('Выключить') }))) return;
    setBusy(true);
    setError(null);
    try {
      await hwRpc('remote_settings_save', { p_enabled: on, p_price: price, p_videos: videos, p_reply_hours: hours });
      await reload();
    } catch (e) {
      setError(remoteError(e));
    }
    setBusy(false);
  };
  const field = (id: string, label: string, k: keyof typeof f, mode: 'numeric' | 'decimal') => (
    <div>
      <label className="ks-field-label" htmlFor={id}>{label}</label>
      <input id={id} className="ks-input" inputMode={mode} value={f[k]} disabled={busy} autoComplete="off" onChange={e => { const v = e.target.value; setF(p => ({ ...p, [k]: v })); }} />
    </div>
  );
  return (
    <form className="ks-card" style={{ marginBottom: 12 }} onSubmit={e => { e.preventDefault(); void save(); }}>
      <h2>{tr('Условия подписки')}</h2>
      <p className="muted">{tr('Для детей не из клуба. Родитель платит переводом или наличными, вы подтверждаете оплату.')}</p>
      {field('rc-price', tr('Цена за месяц, ₾'), 'price', 'decimal')}
      {field('rc-videos', tr('Видео на проверку за месяц'), 'videos', 'numeric')}
      {field('rc-hours', tr('Срок ответа тренера, часов'), 'hours', 'numeric')}
      <SwitchRow id="rc-enabled" label={tr('Принимать заявки')} checked={on} disabled={busy} onChange={setOn} />
      {on && !hasTasks && <p className="muted">{tr('Опубликованных заданий пока нет: ученику будет нечего выполнять.')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="ks-btn" disabled={busy || !dirty}>{busy ? tr('Сохраняю…') : tr('Сохранить')}</button>
      {dialog}
    </form>
  );
}

export function RemoteStudentCard({ m, data, reload, onRemoved }: { m: RemoteMember; data: RemoteAdminData; reload: () => Promise<void>; onRemoved: () => void }) {
  const { ask, dialog } = useConfirm();
  const [sheet, setSheet] = useState<'pay' | 'void' | null>(null);
  const [method, setMethod] = useState('');
  const [date, setDate] = useState(() => clubDay());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const key = useRef<{ from: string; id: string } | null>(null);
  const price = data.settings.price;
  const paidAhead = Boolean(m.renew_from && m.ends_at && m.renew_from !== m.ends_at);

  const act = async (run: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const text = await run();
      setSheet(null);
      setNote(text);
    } catch (e) {
      setSheet(null);
      setError(remoteError(e));
    }
    await reload(); // и после ошибки: ответ мог потеряться, а запись уже в базе
    setBusy(false);
  };
  const pay = () => act(async () => {
    // ключ привязан к оплачиваемому месяцу: повтор после потери связи не запишет платеж дважды, а следующий месяц получит новый ключ
    const from = m.renew_from ?? '';
    if (key.current?.from !== from) key.current = { from, id: newFeeKey() };
    const r = await hwRpc<{ ends_at: string }>('remote_confirm_payment', { p_member: m.member_id, p_price: price, p_renew_from: m.renew_from, p_method: method, p_paid_on: date, p_req: key.current.id });
    key.current = null;
    return tr('Оплата записана, подписка до {date}. Родитель получит сообщение.', { date: remoteDate(r.ends_at) });
  });
  const cancelPay = () => act(async () => {
    await hwRpc('remote_void_payment', { p_period: m.last_period!.id, p_reason: reason.trim() });
    setReason('');
    return tr('Оплата отменена, в кассе записан возврат.');
  });
  const setCoach = (id: string) => act(async () => { await hwRpc('remote_set_coach', { p_member: m.member_id, p_coach: id || null }); return id ? tr('Тренер назначен.') : tr('Тренер снят.'); });
  const remove = async () => {
    if (!(await ask({ title: m.last_period ? tr('Закрыть подписку?') : tr('Удалить заявку?'), lines: [[tr('Ребенок'), m.name]],
      note: m.last_period ? tr('Видео ребенка будут удалены. Платежи останутся в кассе.') : tr('Данные ребенка будут удалены, родитель получит сообщение.'), confirmLabel: m.last_period ? tr('Закрыть') : tr('Удалить'), danger: true }))) return;
    setBusy(true);
    setError(null);
    try {
      await hwRpc('remote_leave', { p_member: m.member_id });
      await reload();
      onRemoved();
    } catch (e) {
      setError(remoteError(e));
      setBusy(false);
    }
  };
  return (
    <>
      <h1>{m.name}</h1>
      <p className="muted">{[m.birth_year ? tr('{n} г. р.', { n: m.birth_year }) : null, tr('Заявка от {date}', { date: remoteDate(m.requested_at) })].filter(Boolean).join(' · ')}</p>
      <section className="ks-card" style={{ marginBottom: 12 }}>
        <p>{tr('Родитель: {name}', { name: m.parent_name || tr('Без имени') })}{m.parent_username && <> · <a href={`https://t.me/${encodeURIComponent(m.parent_username)}`} target="_blank" rel="noreferrer">@{m.parent_username}</a></>}</p>
        {m.about && <p className="hw-text">{m.about}</p>}
        <label className="ks-field-label" htmlFor="rc-coach">{tr('Кто проверяет видео')}</label>
        <select id="rc-coach" className="ks-select" value={m.coach_id ?? ''} disabled={busy} onChange={e => void setCoach(e.target.value)}>
          <option value="">{tr('Только администратор')}</option>
          {data.coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          {m.coach_id && !data.coaches.some(c => c.id === m.coach_id) && <option value={m.coach_id}>{tr('Прежний тренер')}</option>}
        </select>
      </section>
      <section className="ks-card">
        <h2>{tr('Подписка')}</h2>
        {m.state === 'waiting' && <p>{tr('Оплаты пока нет, задания закрыты.')}</p>}
        {m.state === 'ended' && <p>{tr('Оплаченный месяц закончился, новые задания закрыты.')}</p>}
        {m.state === 'active' && <p>{tr('Осталось видео: {n} из {total}', { n: videosLeft(m), total: m.video_limit ?? 0 })}{m.paid_until && <> · {tr('Оплачено до {date}', { date: remoteDate(m.paid_until) })}</>}</p>}
        {m.overdue > 0 && <p><Pill tone="danger">{tr('Просрочено: {n}', { n: m.overdue })}</Pill></p>}
        {m.last_period && <p className="muted">{tr('Последняя оплата: {sum} ₾', { sum: m.last_period.price })}{m.last_period.method && `, ${tr(m.last_period.method)}`}{m.last_period.paid_on && `, ${remoteDate(`${m.last_period.paid_on}T12:00:00Z`)}`}</p>}
        {!data.settings.enabled ? <p className="muted">{tr('Подписка выключена: новую оплату записать нельзя.')}</p>
          : paidAhead ? <p className="muted">{tr('Следующий месяц уже оплачен.')}</p>
          : <button type="button" className="ks-btn" disabled={busy} onClick={() => { setError(null); setSheet('pay'); }}>{m.renew_from ? tr('Записать оплату следующего месяца') : tr('Подтвердить оплату')}</button>}
        {m.last_period && <button type="button" className="ks-btn sm secondary" style={{ marginTop: 8 }} disabled={busy} onClick={() => { setError(null); setSheet('void'); }}>{tr('Отменить последнюю оплату')}</button>}
        {!m.renew_from && <button type="button" className="ks-btn sm danger" style={{ marginTop: 8 }} disabled={busy} onClick={() => void remove()}>{m.last_period ? tr('Закрыть подписку') : tr('Удалить заявку')}</button>}
        {note && <p role="status">{note}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      {sheet === 'pay' && (
        <ConfirmSheet title={tr('Деньги получены?')} busy={busy} confirmDisabled={!method || !date} confirmLabel={tr('Записать оплату')} onCancel={() => setSheet(null)} onConfirm={() => void pay()}
          lines={[[tr('Ребенок'), m.name], [tr('Сумма'), `${price} ${currencySign()}`], [tr('Месяц начнется'), m.renew_from ? remoteDate(m.renew_from) : tr('Сегодня')]]}
          note={tr('Платеж появится в кассе как «Дистанционный тренер».')}>
          <label className="ks-field-label" htmlFor="rc-method">{tr('Способ оплаты')}</label>
          <select id="rc-method" className="ks-select" value={method} disabled={busy} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите')}</option><PaymentMethodOptions /></select>
          <label className="ks-field-label" htmlFor="rc-date">{tr('Дата оплаты')}</label>
          <input id="rc-date" type="date" className="ks-input" value={date} max={clubDay()} disabled={busy} onChange={e => setDate(e.target.value)} />
        </ConfirmSheet>
      )}
      {sheet === 'void' && m.last_period && (
        <ConfirmSheet title={tr('Отменить оплату?')} danger busy={busy} confirmDisabled={reason.trim().length < 3} confirmLabel={tr('Отменить оплату')} cancelLabel={tr('Не отменять')} onCancel={() => setSheet(null)} onConfirm={() => void cancelPay()}
          lines={[[tr('Ребенок'), m.name], [tr('Сумма'), `${m.last_period.price} ${currencySign()}`], [tr('Месяц до'), remoteDate(m.last_period.ends_at)]]}
          note={tr('Этот месяц закроется сразу, в кассе появится возврат на всю сумму. Деньги родителю верните отдельно.')}>
          <ExpandableTextarea label={tr('Причина')} value={reason} onChange={setReason} rows={2} maxLength={300} readOnly={busy} />
        </ConfirmSheet>
      )}
      {dialog}
    </>
  );
}
