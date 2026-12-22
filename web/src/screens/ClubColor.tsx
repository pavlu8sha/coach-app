import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useDirtyGuard } from '../nav';
import { BRAND_COLOR_KEY, cleanColor, clubColorSaved } from '../lib/clubColor';
import { writeSetting } from '../lib/settingWrite';
import { inTelegram } from '../lib/telegram';
import { STANDARD_COLOR, clubColorError, clubTheme, standardTheme } from '../ui/clubTheme';
import { themeScheme, useThemeVersion } from '../ui/telegram-theme';
import { Pill } from '../ui/components';
import { tr } from '../i18n';

// «Цвет клуба» в «Настройках клуба» (docs/CLUB_THEME_ACCEPTANCE.md, Ц9–Ц12): один цвет, остальные оттенки считает ui/clubTheme.ts.
export const CLUB_COLORS: { name: string; color: string | null }[] = [
  { name: tr('Стандартный'), color: null },
  { name: tr('Красный'), color: '#c8102e' },
  { name: tr('Бордовый'), color: '#7a1f2b' },
  { name: tr('Оранжевый'), color: '#f36c21' },
  { name: tr('Желтый'), color: '#ffd100' },
  { name: tr('Зеленый'), color: '#00843d' },
  { name: tr('Бирюзовый'), color: '#00857c' },
  { name: tr('Голубой'), color: '#6cace4' },
  { name: tr('Синий'), color: '#0a4fd0' },
  { name: tr('Фиолетовый'), color: '#6f2c91' },
  { name: tr('Черный'), color: '#1a1a1a' },
];
/** Стандартный цвет, введенный кодом, — это стандартная тема, а не похожая на нее. */
const normalize = (v: string): string | null => (v.toLowerCase() === STANDARD_COLOR ? null : v.toLowerCase());

export default function ClubColor({ clubId, saved, onSaved }: { clubId: string; saved: string | undefined; onSaved: () => void }) {
  useThemeVersion(); // смена темы пересчитывает предпросмотр
  const current = cleanColor(saved);
  const [color, setColor] = useState<string | null>(current);
  const [code, setCode] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const base = useRef(current);
  useEffect(() => {
    if (base.current === current) return;
    base.current = current;
    setColor(current);
    setCode(current ?? '');
  }, [current]);

  const typed = code.trim();
  const codeError = typed === '' ? null : clubColorError(typed);
  useDirtyGuard(color !== current || codeError !== null);
  const scheme = themeScheme();
  const preview = useMemo(() => {
    const t = Object.entries(color ? clubTheme(color, scheme) : standardTheme(scheme));
    // Внутри Telegram фон и карточки остаются из его темы, предпросмотр показывает то же
    return Object.fromEntries(t.filter(([k]) => !(inTelegram() && (k === 'bg' || k === 'surface'))).map(([k, v]) => [`--ks-${k}`, v])) as CSSProperties;
  }, [color, scheme]);

  const pick = (c: string | null) => { setColor(c); setCode(c ?? ''); setMsg(null); };
  const type = (v: string) => {
    setCode(v);
    setMsg(null);
    const t = v.trim();
    if (t === '') setColor(null);
    else if (clubColorError(t) === null) setColor(normalize(t));
  };
  const save = async (next: string | null) => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await writeSetting(clubId, BRAND_COLOR_KEY, '', next);
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: tr('Не удалось сохранить цвет. Проверьте связь и повторите.') });
    base.current = next;
    setColor(next);
    setCode(next ?? '');
    clubColorSaved(next);
    setMsg({ ok: true, text: tr('Сохранено. Остальные увидят цвет при следующем открытии приложения.') });
    onSaved();
  };

  return (
    <section aria-labelledby="club-color-title">
      <h2 id="club-color-title" className="ks-section-title">{tr('Цвет клуба')}</h2>
      <div className="ks-card">
        <p className="muted" style={{ margin: 0 }}>{tr('Цвет кнопок и вкладок у тренеров, родителей и детей клуба. Цвета оплаты, долга и отметок не меняются.')}</p>
        <fieldset className="ks-colors" disabled={busy}>
          <legend className="visually-hidden">{tr('Готовые цвета')}</legend>
          {CLUB_COLORS.map(c => (
            <label key={c.name} title={c.name}>
              <input type="radio" name="club-color" aria-label={c.name} checked={color === c.color && codeError === null} onChange={() => pick(c.color)} />
              <span style={{ background: c.color ?? STANDARD_COLOR }} />
            </label>
          ))}
        </fieldset>
        <div className="ks-color-own">
          <label className="field">{tr('Свой цвет, код')}
            <input value={code} placeholder="#25335a" maxLength={9} autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={busy}
              aria-invalid={codeError !== null} aria-describedby={codeError ? 'club-color-error' : undefined} onChange={e => type(e.target.value)} />
          </label>
          <input type="color" aria-label={tr('Выбрать на палитре')} disabled={busy} value={color ?? STANDARD_COLOR} onChange={e => type(e.target.value)} />
        </div>
        {codeError && <p id="club-color-error" role="alert" className="error">{codeError === 'light'
          ? tr('Цвет слишком светлый: кнопки не видны на белом. Возьмите второй цвет клуба.')
          : tr('Код цвета: # и шесть знаков, например #c8102e.')}</p>}
        <div className="ks-color-preview" style={preview} role="group" aria-label={tr('Как это выглядит')}>
          <div className="ks-color-tabs" aria-hidden="true"><b>{tr('Сегодня')}</b><span>{tr('Неделя')}</span></div>
          <div className="ks-color-pills"><Pill tone="primary">U10-B</Pill><Pill tone="success" dot>{tr('Оплачено')}</Pill><Pill tone="danger" dot>{tr('Долг')}</Pill></div>
          <span className="ks-btn" aria-hidden="true">{tr('Записаться')}</span>
        </div>
        <div className="two" style={{ marginTop: 12 }}>
          <button type="button" className="ks-btn" disabled={busy || codeError !== null || color === current} onClick={() => void save(color)}>{tr('Сохранить цвет')}</button>
          {current !== null && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void save(null)}>{tr('Вернуть стандартный')}</button>}
        </div>
        {msg && <p className={msg.ok ? 'muted' : 'error'} role={msg.ok ? 'status' : 'alert'} style={{ margin: '8px 0 0' }}>{msg.text}</p>}
      </div>
    </section>
  );
}
