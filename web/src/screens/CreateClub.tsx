import { useState } from 'react';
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();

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
      await createClubWithTelegram(initData() ?? '', { title: title.trim(), short_title: short.trim() || null, currency, time_zone: zone, ...(move ? { move: true as const } : {}) });
      onDone();
    } catch (e) {
      setBusy(false);
      if (e instanceof AuthError && (e.code === 'club_link_inactive' || e.code === 'other_club')) return onRefused(e);
      console.error('создание клуба', e instanceof AuthError ? `${e.code} ${e.detail}` : e);
      setError(e instanceof AuthError ? e.text : userError(e, genericKnown));
    }
  };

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
        <button type="submit" className="ks-btn" style={{ marginTop: 12 }} disabled={busy}>{busy ? tr('Создаем клуб…') : tr('Создать клуб')}</button>
      </form>
      {dialog}
    </main>
  );
}
