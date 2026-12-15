import { useState } from 'react';
import { coachError } from '../lib/coach';
import { userError } from '../lib/userError';
import { ADMIN_CHAT, BRANCHES } from '../lib/clubInfo';
import { supabase } from '../lib/supabase';
import { useDirtyGuard, useNav, useSubEntry } from '../nav';
import Privacy from './Privacy';
import { tr } from '../i18n';

const YEAR = new Date().getFullYear();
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
export default function TrialForm({ startOpen = false }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [parent, setParent] = useState('');
  const [child, setChild] = useState('');
  const [year, setYear] = useState('');
  const [phone, setPhone] = useState('');
  const [branch, setBranch] = useState('');
  const [agreed, setAgreed] = useState(false);
  const nav = useNav();
  const policy = Boolean(useSubEntry('policy')); // политика — запись стека: форма остается смонтированной, введенное не теряется
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // пока открыта политика, форма остается в памяти (введенное не теряется), поэтому предупреждать об уходе незачем
  useDirtyGuard(!policy && !sent && [parent, child, year, phone, branch].some(v => v.trim() !== ''));
  const H = startOpen ? 'h1' : 'h2'; // отдельным экраном (startOpen) это заголовок страницы
  if (policy) return <Privacy onBack={() => nav.back()} />;
  if (sent) {
    return (
      <section className="ks-card">
        <H>{tr('Заявка отправлена')}</H>
        <p className="muted">{tr('Администратор клуба свяжется с вами и предложит время пробной тренировки.')}</p>
      </section>
    );
  }
  if (!open) {
    return (
      <section className="ks-card">
        <h2>{tr('Записаться на пробную тренировку')}</h2>
        <p className="muted">{tr('Оставьте данные ребенка, и администратор подберет группу и время.')}</p>
        <button type="button" className="ks-btn" onClick={() => setOpen(true)}>{tr('Записаться на пробную')}</button>
        <a className="ks-btn secondary" href={ADMIN_CHAT} target="_blank" rel="noreferrer">{tr('Написать администратору')}</a>
      </section>
    );
  }
  const y = Number(year);
  const valid = parent.trim().length > 1 && child.trim().length > 2 && y >= YEAR - 18 && y <= YEAR - 2 && /^\+?[0-9 ()-]{7,20}$/.test(phone.trim()) && agreed;
  // чего не хватает для отправки: кнопка серая без причины сбивала с толку (год рождения вне диапазона)
  const missing = [
    ...(parent.trim().length > 1 ? [] : [tr('имя родителя')]),
    ...(child.trim().length > 2 ? [] : [tr('имя и фамилию ребенка')]),
    ...(y >= YEAR - 18 && y <= YEAR - 2 ? [] : [tr('год рождения ребенка от {x} до {x2}', { x: YEAR - 18, x2: YEAR - 2 })]),
    ...(/^\+?[0-9 ()-]{7,20}$/.test(phone.trim()) ? [] : [tr('телефон: цифры, можно с «+»')]),
    ...(agreed ? [] : [tr('согласие на обработку данных')]),
  ];
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await supabase.rpc('lead_submit_app', { parent: parent.trim(), child: child.trim(), byear: y, phone: phone.trim(), wish: branch ? tr('Филиал: {branch}', { branch }) : null, consent: agreed });
      if (r.error) return setError(err(r.error));
      setSent(true);
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ks-card">
      <H>{tr('Запись на пробную тренировку')}</H>
      <form onSubmit={e => { e.preventDefault(); if (valid && !busy) void submit(); }}>
        <input className="ks-input" value={parent} onChange={e => setParent(e.target.value)} placeholder={tr('Ваше имя')} aria-label={tr('Ваше имя')} autoComplete="name" />
        <input className="ks-input" style={{ marginTop: 8 }} value={child} onChange={e => setChild(e.target.value)} placeholder={tr('Имя и фамилия ребенка')} aria-label={tr('Имя и фамилия ребенка')} autoComplete="off" />
        <input className="ks-input" style={{ marginTop: 8 }} value={year} onChange={e => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder={tr('Год рождения ребенка')} aria-label={tr('Год рождения ребенка')} inputMode="numeric" />
        <input className="ks-input" style={{ marginTop: 8 }} value={phone} onChange={e => setPhone(e.target.value)} placeholder={tr('Телефон')} aria-label={tr('Телефон')} inputMode="tel" autoComplete="tel" />
        <select className="ks-select" style={{ marginTop: 8 }} value={branch} onChange={e => setBranch(e.target.value)} aria-label={tr('Удобный филиал')}>
          <option value="">{tr('Удобный филиал (необязательно)')}</option>
          {BRANCHES.map(b => <option key={b.name}>{b.name}</option>)}
        </select>
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 12 }}>
          <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} style={{ marginTop: 4 }} />
          <span className="muted note">{tr('Я согласен(на) на обработку моих данных и данных ребенка для записи в клуб, как описано в')} <button type="button" className="link-btn" onClick={() => nav.push('policy')}>{tr('Политике конфиденциальности')}</button>.</span>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {missing.length > 0 && <p className="muted note" style={{ marginTop: 12 }}>{tr('Чтобы отправить заявку, укажите: {x}.', { x: missing.join('; ') })}</p>}
        <button className="ks-btn" style={{ marginTop: 12 }} disabled={!valid || busy}>{tr('Отправить заявку')}</button>
      </form>
    </section>
  );
}
