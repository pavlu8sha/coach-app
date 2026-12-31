import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { tr } from '../i18n';
import { platformColorFault, validatePlatformReceipt, validatePlatformSnapshot, type PlatformColorAction, type PlatformColorFault, type PlatformColorPort, type PlatformColorSnapshot } from '../lib/platformClubColor';
export type { PlatformColorPort, PlatformColorSnapshot } from '../lib/platformClubColor';
import { STANDARD_COLOR, clubColorError, clubTheme, standardTheme } from './clubTheme';
import { clubColors, MYFCAPP_GREEN } from './clubPalette';
import { BackNav } from './nav';
import { useDirtyGuard } from '../nav/dirtyGuard';
import { ConfirmSheet } from './ConfirmSheet';
import { Pill } from './components';

export type PlatformColorClub = { id: string; title: string };
const colorName = (color: string | null) => color ?? tr('Стандартный');

// The list reads in one bulk request; an absent row is unknown, never a standard color.
export function PlatformColorEntry({ snapshot, loading, onOpen }: { snapshot?: PlatformColorSnapshot; loading: boolean; onOpen: () => void }) {
  return <div style={{ marginTop: 12 }}>
    {loading ? <p className="muted" role="status">{tr('Загрузка цвета клуба…')}</p> : !snapshot ? <p className="muted" role="status">{tr('Не удалось получить текущий цвет.')}</p> : <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
      <span aria-hidden="true" style={{ background: snapshot.color ?? STANDARD_COLOR, width: 24, height: 24, flex: '0 0 24px', borderRadius: '50%', border: '1px solid var(--ks-border-strong)' }} />
      <span>{tr('Текущий цвет')}: {colorName(snapshot.color)}</span>
    </div>}
    {!loading && <button className="ks-btn secondary" onClick={onOpen}>{tr('Цвет клуба')}</button>}
  </div>;
}

function Preview({ color, theme }: { color: string | null; theme: 'light' | 'dark' }) {
  const palette = color && !clubColorError(color) ? clubTheme(color, theme) : standardTheme(theme);
  const style = Object.fromEntries(Object.entries(palette).map(([k,v]) => [`--ks-${k}`, v])) as CSSProperties;
  return <div className="ks-color-preview" style={style} role="group" aria-label={theme === 'light' ? tr('Светлая тема') : tr('Темная тема')}>
    <p style={{ margin: '0 0 8px', fontWeight: 700 }}>{theme === 'light' ? tr('Светлая тема') : tr('Темная тема')}</p>
    <div className="ks-color-tabs" aria-hidden="true"><b>{tr('Сегодня')}</b><span>{tr('Неделя')}</span></div>
    <div className="ks-color-pills"><Pill tone="primary">U10-B</Pill><Pill tone="success" dot>{tr('Оплачено')}</Pill><Pill tone="danger" dot>{tr('Долг')}</Pill></div>
    <span className="ks-btn" aria-hidden="true">{tr('Записаться')}</span>
  </div>;
}

export default function PlatformClubColor({ club, port, onBack, onUnavailable }: { club: PlatformColorClub; port: PlatformColorPort; onBack: () => void; onUnavailable?: (kind: PlatformColorFault) => void }) {
  const [base, setBase] = useState<PlatformColorSnapshot | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'busy' | 'unknown' | 'acknowledged'>('loading');
  const [retryAction, setRetryAction] = useState<PlatformColorAction | null>(null);
  const [closed, setClosed] = useState<PlatformColorFault | null>(null);
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState<'save' | 'leave' | null>(null);
  const epoch = useRef(0);
  const locked = useRef(false);
  const validCode = code.trim() === '' || clubColorError(code.trim()) === null;
  const dirty = !!base && (color !== base.color || (!validCode && code.trim() !== (base.color ?? '')));
  // Standard browser/Telegram app-close warning. Internal Back retains its own dialog
  // because it preserves the hidden invitation draft and must not discard that state.
  useDirtyGuard(!closed && (dirty || state === 'busy' || state === 'unknown'));
  const apply = (s: PlatformColorSnapshot) => { setBase(s); setColor(s.color); setCode(s.color ?? ''); };

  const closeFor = (kind: PlatformColorFault) => {
    if (kind !== 'forbidden' && kind !== 'missing-club' && kind !== 'unavailable') return false;
    setClosed(kind); setRetryAction(null); setBase(null); setState('error');
    onUnavailable?.(kind);
    return true;
  };
  const load = async (reason: 'initial' | 'refresh' | 'conflict' | 'acknowledged' = 'initial') => {
    const version = ++epoch.current;
    locked.current = true;
    setState('loading'); setRetryAction(null); setMessage('');
    try {
      const fresh = validatePlatformSnapshot(club.id, await port.read(club.id));
      if (version !== epoch.current) return;
      apply(fresh); setState('ready');
      if (reason === 'conflict') setMessage(tr('Текущий цвет изменился. Проверьте его перед новым сохранением.'));
      if (reason === 'refresh') setMessage(tr('Текущий цвет обновлен. Проверьте его перед новым сохранением.'));
      if (reason === 'acknowledged') setMessage(tr('Сохранение подтверждено. Текущий цвет обновлен.'));
    } catch (error) {
      if (version === epoch.current && !closeFor(platformColorFault(error))) {
        setBase(null); setState('error');
        if (reason === 'conflict') setMessage(tr('Текущий цвет изменился. Сначала получите его заново.'));
        if (reason === 'acknowledged') setMessage(tr('Сохранение подтверждено. Не удалось обновить текущий цвет.'));
      }
    } finally { if (version === epoch.current) locked.current = false; }
  };
  useEffect(() => {
    void load();
    return () => { ++epoch.current; };
    // This editor is also keyed by club ID in the parent, and every request captures its epoch.
  }, [club.id, port]);
  const back = () => {
    if (confirm) { setConfirm(null); return; }
    if (state === 'busy') return;
    if (state === 'unknown' || dirty && state === 'ready') setConfirm('leave');
    else onBack();
  };
  const pick = (value: string | null) => { setColor(value); setCode(value ?? ''); setMessage(''); };
  const type = (value: string) => {
    setCode(value); setMessage('');
    const v = value.trim();
    if (v === '') setColor(null);
    else if (!clubColorError(v)) setColor(v.toLowerCase() === STANDARD_COLOR ? null : v.toLowerCase());
  };
  const save = async (previous?: PlatformColorAction) => {
    if (locked.current || (!previous && (!base || !dirty || !validCode || state !== 'ready')) || (previous && (state !== 'unknown' || previous !== retryAction))) return;
    // Freeze the exact request before the first write. Explicit retries reuse it byte-for-byte;
    // conflicts/known errors discard it and require a fresh read and confirmation.
    const action = previous ?? Object.freeze({ clubId: club.id, color, expectedRevision: base!.revision });
    const version = ++epoch.current;
    locked.current = true;
    setConfirm(null); setState('busy'); setMessage('');
    let receipt;
    try {
      receipt = validatePlatformReceipt(action, await port.write(action));
    } catch (error) {
      if (version !== epoch.current) return;
      locked.current = false;
      const kind = platformColorFault(error);
      if (closeFor(kind)) return;
      if (kind === 'conflict' || kind === 'revision') { await load(kind === 'conflict' ? 'conflict' : 'refresh'); return; }
      if (kind === 'bad-color' || kind === 'light') {
        setRetryAction(null); setState('ready');
        setMessage(tr(kind === 'light' ? 'Цвет слишком светлый: кнопки не видны на белом. Возьмите второй цвет клуба.' : 'Код цвета: # и шесть знаков, например #c8102e.'));
        return;
      }
      setRetryAction(action); setState('unknown'); setMessage(tr('Не удалось подтвердить сохранение. Повторите ту же операцию или проверьте текущий цвет.'));
      return;
    }
    if (version !== epoch.current) return;
    setRetryAction(null);
    // Explicit success receipt proves this call. A failed follow-up read does not authorize a second write.
    try {
      const fresh = validatePlatformSnapshot(club.id, await port.read(club.id));
      if (version !== epoch.current) return;
      apply(fresh); setState('ready');
      setMessage(fresh.color === receipt.color ? tr('Сохранено. Остальные увидят цвет при следующем открытии приложения.') : tr('Текущий цвет изменился. Проверьте его перед новым сохранением.'));
    } catch (error) {
      if (version !== epoch.current) return;
      if (!closeFor(platformColorFault(error))) {
        setBase(null); setState('acknowledged'); setMessage(tr('Сохранение подтверждено. Не удалось обновить текущий цвет.'));
      }
    } finally { if (version === epoch.current) locked.current = false; }
  };

  return <main className="page">
    <BackNav onBack={back} localConfirmation />
    <h1>{tr('Цвет клуба')}</h1>
    <p style={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{club.title}</p>
    <p className="muted">{tr('Изменение относится только к выбранному клубу. Цвет кабинета платформы не меняется.')}</p>
    {closed ? <p role="alert">{tr(closed === 'forbidden' ? 'Нет права изменять цвет клуба.' : closed === 'missing-club' ? 'Клуб не найден. Обновите список клубов.' : 'Редактор цвета пока недоступен.')}</p> : state === 'acknowledged' ? <div className="ks-card"><p role="status">{message}</p><button className="ks-btn" onClick={() => void load('acknowledged')}>{tr('Проверить текущий цвет')}</button></div> : state === 'loading' ? <p role="status" className="muted">{tr('Загрузка цвета клуба…')}</p> : state === 'error' ? <div className="ks-card">
      <p role="alert">{message || tr('Не удалось получить текущий цвет.')}</p>
      <button type="button" className="ks-btn" onClick={() => void load()}>{tr('Повторить')}</button>
    </div> : base && <section className="ks-card">
      <p>{tr('Текущий цвет')}: <b>{colorName(base.color)}</b></p>
      <fieldset className="ks-colors" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(44px, 1fr))' }} disabled={state !== 'ready' || confirm !== null}>
        <legend className="visually-hidden">{tr('Готовые цвета')}</legend>
        {[{ name:'MyFCApp · ' + tr('Зеленый'), color:MYFCAPP_GREEN }, ...clubColors()].map(c => <label key={c.name} title={c.name}>
          <input type="radio" name="platform-club-color" aria-label={c.name} checked={color === c.color && validCode} onChange={() => pick(c.color)} />
          <span style={{ background: c.color ?? STANDARD_COLOR }} />
        </label>)}
      </fieldset>
      <div className="ks-color-own">
        <label className="field">{tr('Свой цвет, код')}<input value={code} placeholder="#25335a" maxLength={9} autoCapitalize="none" spellCheck={false} disabled={state !== 'ready' || confirm !== null} aria-invalid={!validCode} onChange={e => type(e.target.value)} /></label>
        <input type="color" aria-label={tr('Выбрать на палитре')} value={color ?? STANDARD_COLOR} disabled={state !== 'ready' || confirm !== null} onChange={e => type(e.target.value)} />
      </div>
      {!validCode && <p role="alert" className="error">{tr(clubColorError(code.trim()) === 'light' ? 'Цвет слишком светлый: кнопки не видны на белом. Возьмите второй цвет клуба.' : 'Код цвета: # и шесть знаков, например #c8102e.')}</p>}
      <Preview color={color} theme="light" /><Preview color={color} theme="dark" />
      <div className="two" style={{ marginTop: 12 }}>
        <button className="ks-btn secondary" disabled={state !== 'ready' || confirm !== null || color === null && validCode} onClick={() => pick(null)}>{tr('Вернуть стандартный')}</button>
        <button className="ks-btn" disabled={state !== 'ready' || confirm !== null || !dirty || !validCode} onClick={() => setConfirm('save')}>{state === 'busy' ? tr('Сохранение…') : tr('Сохранить цвет')}</button>
      </div>
      {message && <p role={state === 'unknown' ? 'alert' : 'status'}>{message}</p>}
      {state === 'unknown' && <div className="two" style={{ marginTop: 8 }}>
        <button className="ks-btn secondary" onClick={() => void load('refresh')}>{tr('Проверить текущий цвет')}</button>
        <button className="ks-btn" disabled={!retryAction} onClick={() => { if (retryAction) void save(retryAction); }}>{tr('Повторить сохранение')}</button>
      </div>}
    </section>}
    {confirm === 'save' && base && <ConfirmSheet title={tr('Изменить цвет этого клуба?')} lines={[[tr('Клуб'), club.title], [tr('Текущий цвет'), colorName(base.color)], [tr('Новый цвет'), colorName(color)]]} note={tr('Новый цвет увидят пользователи выбранного клуба.')} confirmLabel={tr('Сохранить цвет')} onConfirm={() => void save()} onCancel={() => setConfirm(null)} />}
    {confirm === 'leave' && <ConfirmSheet title={tr(state === 'unknown' ? 'Сохранение не подтверждено. Вернуться к списку?' : 'Выйти без сохранения цвета?')} note={state === 'unknown' ? tr('Текущий цвет будет загружен заново в списке клубов.') : undefined} confirmLabel={tr('Выйти')} onConfirm={onBack} onCancel={() => setConfirm(null)} />}
  </main>;
}
