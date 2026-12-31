import { clubTheme } from '../ui/clubTheme';
import { themeScheme, useThemeVersion } from '../ui/telegram-theme';
import { CLUB_COLORS, MYFCAPP_GREEN } from '../ui/clubPalette';
import { writeSetting } from '../lib/settingWrite';
import { BRAND_COLOR_KEY, colorSession, clubColorSaved } from '../lib/clubColor';
import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { AuthError, createClubWithTelegram } from '../lib/auth';
import { CURRENCIES, type CurrencyCode } from '../lib/currency';
import { ZONES, clubLocal, deviceZone, zoneCity } from '../lib/clubTime';
import { initData } from '../lib/telegram';
import { useConfirm } from '../ui/ConfirmSheet';
import { genericKnown, userError } from '../lib/userError';

// «Создайте свой клуб» (0446): открывается до входа по одноразовой ссылке в общем боте. Условия: docs/CLUB_SELF_CREATE_ACCEPTANCE.md.
const phoneZone = (): string => {
  const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return Object.keys(ZONES).find(k => k === z || deviceZone(k) === z) ?? '';
};

export default function CreateClub({ move = false, onDone, onRefused }: { /** Гость Kickstart переходит в свой клуб (0457) */ move?: boolean; onDone: () => void; onRefused: (e: unknown) => void }) {
  const [title, setTitle] = useState('');
  const [short, setShort] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode | ''>('');
  const [zone, setZone] = useState(phoneZone);
  const [color, setColor] = useState(MYFCAPP_GREEN);
  useThemeVersion();
  const preview = clubTheme(color, themeScheme());
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();

  const saveColor = async (club: string) => {
    setBusy(true);
    const current = colorSession();
    const result = await writeSetting(club, BRAND_COLOR_KEY, '', color);
    if (!mounted.current) return;
    if (result.error) {
      setPending(club);
      setBusy(false);
      return;
    }
    if (current()) clubColorSaved(color);
    onDone();
  };

  const submit = async () => {
    if (busy) return;
    if (!title.trim()) return setError(tr('Укажите название клуба.'));
    if (!currency) return setError(tr('Выберите валюту.'));
    if (!zone) return setError(tr('Выберите город для времени клуба.'));
    if (move && !(await ask({
      title: tr('Вы перейдете из Kickstart в свой клуб?'),
      note: tr('Один аккаунт Telegram работает только в одном клубе. Войти в Kickstart с этого аккаунта больше не получится.'),
      confirmLabel: tr('Перейти и создать клуб'),
    }))) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createClubWithTelegram(initData() ?? '', { title: title.trim(), short_title: short.trim() || null, currency, time_zone: zone, ...(move ? { move: true as const } : {}) });
      // Повтор после потерянного ответа может оказаться обычным входом.
      if (!mounted.current) return;
      if (created) return saveColor(created);
      setUnconfirmed(true);
    } catch (e) {
      setBusy(false);
      if (e instanceof AuthError && (e.code === 'club_link_inactive' || e.code === 'other_club')) return onRefused(e);
      console.error('создание клуба', e instanceof AuthError ? `${e.code} ${e.detail}` : e);
      setError(e instanceof AuthError ? e.text : userError(e, genericKnown));
    }
  };

  if (unconfirmed) return (
    <main className="page">
      <p role="status">{tr('Вход выполнен. Подтвердить цвет не удалось. Проверьте его в разделе «Настройки клуба» → «Цвет клуба».')}</p>
      <button className="ks-btn" onClick={onDone}>{tr('Продолжить')}</button>
    </main>
  );

  if (pending) return (
    <main className="page">
      <h1>{tr('Клуб создан')}</h1>
      <p role="alert">{tr('Цвет не сохранился. Его можно изменить в настройках клуба.')}</p>
      <button className="ks-btn" disabled={busy} onClick={() => void saveColor(pending)}>{tr('Сохранить цвет еще раз')}</button>
      <button className="ks-btn secondary" disabled={busy} onClick={onDone}>{tr('Продолжить')}</button>
    </main>
  );

  return (
    <main className="page">
      <h1>{tr('Создайте свой клуб')}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>{tr('Вы станете владельцем клуба. Группы, цены, тренеров и родителей добавите после создания.')}</p>
      {move && <p className="muted" style={{ marginBottom: 12 }}>{tr('Сейчас вы гость Kickstart. После создания клуба вы перейдете в него.')}</p>}
      <form className="ks-card" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <label className="field">{tr('Название клуба')}
          <input type="text" value={title} maxLength={80} disabled={busy} onChange={e => { setTitle(e.target.value); setError(null); }} />
        </label>
        <label className="field">{tr('Короткое название, если нужно')}
          <input type="text" value={short} maxLength={40} disabled={busy} onChange={e => setShort(e.target.value)} />
        </label>
        <fieldset className="ks-colors" disabled={busy} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(44px, 1fr))', marginBottom: 12 }}>
          <legend>{tr('Цвет клуба')}</legend>
          {[{ name: 'MyFCApp · ' + tr('Зеленый'), color: MYFCAPP_GREEN }, ...CLUB_COLORS].map(c => c.color && (
            <label key={c.color} title={c.name}>
              <input type="radio" name="club-color" aria-label={c.name} value={c.color} checked={color === c.color} onChange={e => setColor(e.target.value)} />
              <span style={{ background: c.color }} />
            </label>
          ))}
        </fieldset>
        <label className="field">{tr('Валюта')}
          <select value={currency} disabled={busy} onChange={e => { setCurrency(e.target.value as CurrencyCode | ''); setError(null); }}>
            <option value="">{tr('Выберите валюту')}</option>
            {(Object.keys(CURRENCIES) as CurrencyCode[]).map(c => <option key={c} value={c}>{`${tr(CURRENCIES[c].name)} (${CURRENCIES[c].sign})`}</option>)}
          </select>
        </label>
        <label className="field">{tr('Время клуба по городу')}
          <select value={zone} disabled={busy} onChange={e => { setZone(e.target.value); setError(null); }}>
            <option value="">{tr('Выберите город')}</option>
            {Object.keys(ZONES).map(z => <option key={z} value={z}>{zoneCity(z)}</option>)}
          </select>
        </label>
        <p className="muted" style={{ margin: '8px 0 0' }}>
          {zone && `${tr('Сейчас там {t}.', { t: clubLocal(new Date(), deviceZone(zone) ?? undefined).slice(11, 16) })} `}
          {tr('Валюту и город можно исправить в «Настройках клуба», пока нет занятий и оплат.')}
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="ks-btn" style={{ marginTop: 12, background: preview.fill, color: preview['on-fill'] }} disabled={busy}>{busy ? tr('Создаем клуб…') : tr('Создать клуб')}</button>
      </form>
      {dialog}
    </main>
  );
}
