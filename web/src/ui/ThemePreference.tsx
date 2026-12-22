import { useId, useState } from 'react';
import { tr } from '../i18n';
import { getThemePref, saveThemePref, type ThemePref } from '../lib/theme';
import { applyTelegramTheme } from './telegram-theme';

/** Personal appearance, shared across roles on this device, not a club setting.
 *  One choice of three, so a native radio group (#1291): screen readers announce the current mode,
 *  arrow keys move the choice, and there is no tab panel to point to. */
export default function ThemePreference() {
  const [pref, setPref] = useState(getThemePref);
  const name = useId();
  const choose = (next: ThemePref) => {
    saveThemePref(next);
    setPref(next);
    applyTelegramTheme('hybrid');
  };
  const items: { value: ThemePref; label: string }[] = [
    { value: 'auto', label: tr('Авто') },
    { value: 'light', label: tr('Светлая') },
    { value: 'dark', label: tr('Темная') },
  ];

  return (
    <>
      <p className="ks-label">{tr('Тема')}</p>
      <div className="ks-seg ks-seg-radio" role="radiogroup" aria-label={tr('Тема оформления')}>
        {items.map(it => (
          <label key={it.value}>
            <input type="radio" name={name} value={it.value} checked={pref === it.value} onChange={() => choose(it.value)} />
            <span>{it.label}</span>
          </label>
        ))}
      </div>
    </>
  );
}
