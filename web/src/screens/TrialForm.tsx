import { retryTicket } from '../lib/paymentRetry';
import { useEffect, useRef, useState } from 'react';
import { coachError } from '../lib/coach';
import { userError } from '../lib/userError';
import { useClub } from '../lib/clubProfile';
import { ClubLink } from '../ui/ClubLinks';
import { supabase } from '../lib/supabase';
import { useDirtyGuard, useNav, useSubEntry } from '../nav';
import Privacy from './Privacy';
import { tr } from '../i18n';

type Step = 'child' | 'contact' | 'review';
const steps: Step[] = ['child', 'contact', 'review'];
const known = (m: string): string | null =>
  m.includes('consent') ? tr('Нужно согласие. Отметьте его ниже.')
  : m.includes('bad year') ? tr('Проверьте год рождения ребенка.')
  : m.includes('bad phone') ? tr('Проверьте телефон: цифры, можно с «+».')
  : m.includes('bad child') ? tr('Укажите имя и фамилию ребенка.')
  : m.includes('too many leads') ? tr('Сегодня уже отправлено три заявки. Напишите администратору клуба.')
  : m.includes('forbidden') ? tr('Заявку отправляет родитель. Попросите его записаться.')
  : m.includes('not authenticated') ? tr('Сессия закончилась. Закройте приложение и откройте снова.')
  : m.includes('Could not find the function') ? tr('Заявки в приложении пока недоступны. Напишите администратору клуба.')
  : ((t: string) => (t === m ? null : t))(coachError(m)); // coachError на неизвестном возвращает сырой текст: тогда общий
const err = (e: unknown) => userError(e, known);

// Заявка на пробную тренировку из приложения (миграция 0044): попадает администратору в «Еще → Заявки».
export default function TrialForm({ startOpen = false, journey = false, restartFrom }: { startOpen?: boolean; journey?: boolean; restartFrom?: string }) {
  const [open, setOpen] = useState(startOpen);
  const [parent, setParent] = useState('');
  const [child, setChild] = useState('');
  const [year, setYear] = useState('');
  const [phone, setPhone] = useState('');
  const [branch, setBranch] = useState('');
  const branches = useClub()?.branches ?? [];
  const [agreed, setAgreed] = useState(false);
  const nav = useNav();
  const policy = Boolean(useSubEntry('policy')); // политика — запись стека: форма остается смонтированной, введенное не теряется
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [step, setStep] = useState<Step>('child');
  const heading = useRef<HTMLHeadingElement>(null);
  const go = (next: Step) => {
    setError(null);
    setAgreed(false);
    setStep(next);
  };
  useEffect(() => {
    if (open && !policy) heading.current?.focus();
  }, [open, policy, step, sent]);

  // пока открыта политика, форма остается в памяти (введенное не теряется), поэтому предупреждать об уходе незачем
  useDirtyGuard(!policy && !sent && [parent, child, year, phone, branch].some(v => v.trim() !== ''));
  const H = startOpen ? 'h1' : 'h2'; // отдельным экраном (startOpen) это заголовок страницы
  if (policy) return <Privacy onBack={() => nav.back()} />;
  if (sent) {
    return (
      <section className="ks-card">
        <H className="trial-heading" ref={heading} tabIndex={-1}>{tr('Заявка отправлена')}</H>
        <p style={{ overflowWrap: 'anywhere' }}><b>{child.trim()}</b> · {year}</p>
        <p className="muted">{tr('Администратор клуба свяжется с вами и предложит время пробной тренировки.')}</p>
        <p className="ks-hint">{tr('Если вы уже подавали заявку на этого ребенка за последние 24 часа, уточните изменения у администратора.')}</p>
        <div className="ks-btns">
          <ClubLink kind="adminChat" className="ks-btn secondary">{tr('Написать администратору')}</ClubLink>
          <button type="button" className="ks-btn" onClick={() => {
            setChild('');
            setYear('');
            setSent(false);
            go('child');
          }}>{tr('Заявка на другого ребенка')}</button>
        </div>
      </section>
    );
  }
  if (!open) {
    return (
      <section className="ks-card">
        <h2>{tr('Записаться на пробную тренировку')}</h2>
        <p className="muted">{tr('Оставьте данные ребенка, и администратор подберет группу и время.')}</p>
        <button type="button" className="ks-btn" onClick={() => setOpen(true)}>{tr('Записаться на пробную')}</button>
        <ClubLink kind="adminChat" className="ks-btn secondary">{tr('Написать администратору')}</ClubLink>
      </section>
    );
  }
  const currentYear = new Date().getFullYear();
  const y = Number(year);
  const yearOK = year.length === 4 && y >= currentYear - 18 && y <= currentYear - 2;
  const childOK = child.trim().length >= 3 && /\p{L}/u.test(child);
  const parentOK = parent.trim().length >= 2 && /\p{L}/u.test(parent);
  const digits = phone.replace(/\D/g, '').length;
  const phoneOK = /^\+?[0-9 ()-]{7,20}$/.test(phone.trim()) && digits >= 7 && digits <= 15;
  const canProceed = step === 'child' ? childOK && yearOK
    : step === 'contact' ? parentOK && phoneOK : childOK && yearOK && parentOK && phoneOK && agreed;
  const labels = { child: tr('Ребенок'), contact: tr('Контакты'), review: tr('Проверка') };
  const advance = () => {
    if (busy || !canProceed) return;
    if (step === 'review') void submit();
    else go(step === 'child' ? 'contact' : 'review');
  };
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload = { parent: parent.trim(), child: child.trim(), byear: y, phone: phone.trim(), wish: branch ? tr('Филиал: {branch}', { branch }) : null, consent: agreed };
      const ticket = journey ? await retryTicket('lead_submit_trial', [payload, restartFrom ?? null]) : null;
      if (journey && !ticket) throw new Error('trial submit unavailable');
      const r = ticket
        ? await supabase.rpc('lead_submit_trial', { req: ticket.key, ...payload })
        : await supabase.rpc('lead_submit_app', payload);
      if (r.error) return setError(err(r.error));
      if (ticket && r.data?.closed) {
        ticket.settle();
        setError(tr('Эта заявка уже закрыта. Откройте «Мои заявки» и подайте новую заявку.'));
        return;
      }
      ticket?.settle();
      setSent(true);
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ks-card">
      <H className="trial-heading" ref={heading} tabIndex={-1}>{tr('Запись на пробную тренировку')}</H>
      <ol className="trial-steps" aria-label={tr('Этапы заявки')}>
        {steps.map((s, i) => (
          <li key={s} aria-current={step === s ? 'step' : undefined} className={i < steps.indexOf(step) ? 'done' : ''}>
            {labels[s]}
          </li>
        ))}
      </ol>
      <form onSubmit={e => { e.preventDefault(); advance(); }}>
        {step === 'child' && <>
          <p className="muted">{tr('Администратор подберет группу и предложит время. Отправка заявки не бронирует место.')}</p>
          <label className="field">{tr('Имя и фамилия ребенка')}
            <input value={child} onChange={e => setChild(e.target.value)} maxLength={80} autoComplete="off"
              aria-invalid={!!child && !childOK} aria-describedby="trial-latin-name" />
          </label>
          <small id="trial-latin-name" className="muted">{tr('Напишите имя и фамилию ребенка латиницей, как в документе, если он есть.')}</small>
          {child && !childOK && <small className="error">{tr('Укажите имя и фамилию ребенка.')}</small>}
          <label className="field">{tr('Год рождения ребенка')}
            <input value={year} onChange={e => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
              inputMode="numeric" autoComplete="off"
              aria-invalid={!!year && !yearOK} aria-describedby="trial-year-range" />
          </label>
          <small id="trial-year-range" className={year && !yearOK ? 'error' : 'muted'}>
            {tr('Допустимый год рождения ребенка от {x} до {x2}', { x: currentYear - 18, x2: currentYear - 2 })}
          </small>
          <label className="field">{tr('Удобный филиал')}
            <select value={branch} onChange={e => setBranch(e.target.value)} aria-label={tr('Удобный филиал')}>
              <option value="">{tr('Без предпочтений')}</option>
              {branches.map(b => <option key={b.name}>{b.name}</option>)}
            </select>
          </label>
        </>}
        {step === 'contact' && <>
          <p className="muted">{tr('Как с вами связаться, чтобы договориться о пробной тренировке?')}</p>
          <label className="field">{tr('Ваше имя')}
            <input value={parent} onChange={e => setParent(e.target.value)} maxLength={80}
              autoComplete="name" aria-invalid={!!parent && !parentOK} />
          </label>
          {parent && !parentOK && <small className="error">{tr('Укажите имя родителя.')}</small>}
          <label className="field">{tr('Телефон')}
            <input type="tel" value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel"
              aria-invalid={!!phone && !phoneOK} aria-describedby="trial-phone-hint" />
          </label>
          <small className={phone && !phoneOK ? 'error' : 'muted'} id="trial-phone-hint">
            {tr('От 7 до 15 цифр, например +995 555 12 34 56')}
          </small>
        </>}
        {step === 'review' && <>
          <p className="muted">{tr('Проверьте данные перед отправкой.')}</p>
          <div className="trial-summary">
            <div>
              <b>{child.trim()} · {year}</b>
              <div className="muted">{branch ? tr('Филиал: {branch}', { branch }) : tr('Без предпочтений')}</div>
            </div>
            <button type="button" className="link-btn" disabled={busy} onClick={() => go('child')}>{tr('Изменить данные ребенка')}</button>
            <div><b>{parent.trim()}</b><div>{phone.trim()}</div></div>
            <button type="button" className="link-btn" disabled={busy} onClick={() => go('contact')}>{tr('Изменить контакты')}</button>
          </div>
          <label className="check agree">
            <input type="checkbox" checked={agreed} disabled={busy} onChange={e => setAgreed(e.target.checked)} />
            <span className="muted note">{tr('Я согласен(на) на обработку моих данных и данных ребенка для записи в клуб, как описано в')} <button type="button" className="link-btn" disabled={busy} onClick={() => nav.push('policy')}>{tr('Политике конфиденциальности')}</button>.</span>
          </label>
        </>}
        {error && <div role="alert" className="error">
          <p>{error}</p>
          <ClubLink kind="adminChat">{tr('Написать администратору')}</ClubLink>
        </div>}
        <div className="ks-btns">
          {step === 'contact' && <button type="button" className="ks-btn secondary" onClick={() => go('child')}>{tr('К данным ребенка')}</button>}
          <button type="submit" className="ks-btn" disabled={!canProceed || busy}>
            {step === 'child' ? tr('К контактам') : step === 'contact' ? tr('Проверить заявку') : busy ? tr('Отправляем заявку…') : tr('Отправить заявку')}
          </button>
        </div>
      </form>
    </section>
  );
}
