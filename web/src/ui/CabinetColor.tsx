import { useState, type CSSProperties } from 'react';
import { tr } from '../i18n';
import { STANDARD_COLOR, clubColorError, clubTheme, standardTheme } from './clubTheme';
import { clubColors, MYFCAPP_GREEN } from './clubPalette';
import { BackNav } from './nav';
import { useDirtyGuard } from '../nav/dirtyGuard';
import { ConfirmSheet } from './ConfirmSheet';
import { Pill } from './components';

export function cabinetStyle(color: string | null, theme: 'light' | 'dark'): CSSProperties {
  // No global CSS writes or club cache mutation. Default is independent of club branding.
  const tokens = Object.fromEntries(Object.entries(color ? clubTheme(color, theme) : standardTheme(theme)).map(([k,v]) => [`--ks-${k}`, v]));
  return { ...tokens, '--bg': 'var(--ks-bg)', '--bg-2': 'var(--ks-surface)', '--fg': 'var(--ks-text)', '--muted': 'var(--ks-text-muted)', '--accent': 'var(--ks-primary)', '--accent-fg': 'var(--ks-on-primary)', background: 'var(--ks-bg)', color: 'var(--ks-text)', minHeight: '100dvh' } as CSSProperties;
}

function Preview({ color, theme }: { color: string | null; theme: 'light' | 'dark' }) {
  const palette = color && !clubColorError(color) ? clubTheme(color, theme) : standardTheme(theme);
  const style = Object.fromEntries(Object.entries(palette).map(([k,v]) => [`--ks-${k}`, v])) as CSSProperties;
  return <div className="ks-color-preview" style={style} role="group" aria-label={theme === 'light' ? tr('Светлая тема') : tr('Темная тема')}>
    <p style={{ margin: '0 0 8px', fontWeight: 700 }}>{theme === 'light' ? tr('Светлая тема') : tr('Темная тема')}</p>
    <div className="ks-color-tabs" aria-hidden="true"><b>{tr('Клубы')}</b><span>{tr('Приглашения')}</span></div>
    <div className="ks-color-pills"><Pill tone="primary">MyFCApp</Pill><Pill tone="success" dot>{tr('Оплачено')}</Pill><Pill tone="danger" dot>{tr('Долг')}</Pill></div>
    <span className="ks-btn" aria-hidden="true">{tr('Создать ссылку')}</span>
  </div>;
}

export default function CabinetColor({ initial, onSave, onBack }: { initial: string | null; onSave: (color: string | null) => boolean; onBack: () => void }) {
  const [base, setBase] = useState(initial);
  const [color, setColor] = useState(initial);
  const [code, setCode] = useState(initial ?? '');
  const [confirm, setConfirm] = useState<'save' | 'leave' | null>(null);
  const [message, setMessage] = useState<'saved' | 'failed' | null>(null);
  const error = code.trim() ? clubColorError(code.trim()) : null;
  const dirty = color !== base || Boolean(error && code.trim() !== (base ?? ''));
  useDirtyGuard(dirty);
  const pick = (value: string | null) => { setColor(value); setCode(value ?? ''); setMessage(null); };
  const type = (value: string) => {
    setCode(value); setMessage(null);
    if (!value.trim()) setColor(null);
    else if (!clubColorError(value.trim())) setColor(value.trim().toLowerCase());
  };
  const back = () => { if (confirm) setConfirm(null); else if (dirty) setConfirm('leave'); else onBack(); };
  const name = (v: string | null) => v ?? tr('Стандартный');
  return <main className="page">
    <BackNav onBack={back} localConfirmation />
    <h1>{tr('Цвет кабинета')}</h1>
    <p className="muted">{tr('Только ваш кабинет MyFCApp на этом устройстве. Цвета клубов не меняются.')}</p>
    <section className="ks-card">
      <p>{tr('Текущий цвет')}: <b>{name(base)}</b></p>
      <fieldset className="ks-colors" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(44px, 1fr))' }} disabled={confirm !== null}>
        <legend className="visually-hidden">{tr('Готовые цвета')}</legend>
        {[{ name: 'MyFCApp · ' + tr('Зеленый'), color: MYFCAPP_GREEN }, ...clubColors()].map(c => <label key={c.name} title={c.name}>
          <input type="radio" name="cabinet-color" aria-label={c.name} checked={color === c.color && !error} onChange={() => pick(c.color)} />
          <span style={{ background: c.color ?? STANDARD_COLOR }} />
        </label>)}
      </fieldset>
      <div className="ks-color-own">
        <label className="field">{tr('Свой цвет, код')}<input value={code} placeholder="#25335a" maxLength={9} autoCapitalize="none" spellCheck={false} disabled={confirm !== null} aria-invalid={!!error} onChange={e => type(e.target.value)} /></label>
        <input type="color" aria-label={tr('Выбрать на палитре')} value={color ?? STANDARD_COLOR} disabled={confirm !== null} onChange={e => type(e.target.value)} />
      </div>
      {error && <p className="error" role="alert">{tr(error === 'light' ? 'Цвет слишком светлый: выберите более насыщенный цвет.' : 'Код цвета: # и шесть знаков, например #c8102e.')}</p>}
      <Preview color={color} theme="light" /><Preview color={color} theme="dark" />
      <div className="two" style={{ marginTop: 12 }}>
        <button className="ks-btn secondary" disabled={confirm !== null || color === null && !error} onClick={() => pick(null)}>{tr('Вернуть стандартный')}</button>
        <button className="ks-btn" disabled={confirm !== null || !dirty || !!error} onClick={() => setConfirm('save')}>{tr('Сохранить цвет')}</button>
      </div>
      {message && <p role={message === 'failed' ? 'alert' : 'status'}>{tr(message === 'failed' ? 'Не удалось сохранить цвет на устройстве.' : 'Цвет кабинета сохранен на этом устройстве.')}</p>}
    </section>
    {confirm === 'save' && <ConfirmSheet title={tr('Изменить цвет кабинета?')} lines={[[tr('Текущий цвет'), name(base)], [tr('Новый цвет'), name(color)]]} confirmLabel={tr('Сохранить цвет')} onConfirm={() => { setConfirm(null); if (!error && dirty) { if (onSave(color)) { setBase(color); setMessage('saved'); } else setMessage('failed'); } }} onCancel={() => setConfirm(null)} />}
    {confirm === 'leave' && <ConfirmSheet title={tr('Выйти без сохранения цвета?')} confirmLabel={tr('Выйти')} onConfirm={onBack} onCancel={() => setConfirm(null)} />}
  </main>;
}
