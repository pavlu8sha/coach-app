import { useState } from 'react';
import { tr } from '../i18n';
import { getThemePref, saveThemePref, type ThemePref } from '../lib/theme';
import { Segmented } from './components';
import { applyTelegramTheme } from './telegram-theme';

/** Personal appearance, shared across roles on this device, not a club setting. */
export default function ThemePreference() {
  const [pref, setPref] = useState(getThemePref);
  const choose = (next: ThemePref) => {
    saveThemePref(next);
    setPref(next);
    applyTelegramTheme('hybrid');
  };

  return (
    <>
      <p className="ks-label">{tr('Тема')}</p>
      <Segmented
        label={tr('Тема оформления')}
        value={pref}
        onChange={choose}
        items={[
          { value: 'auto', label: tr('Авто') },
          { value: 'light', label: tr('Светлая') },
          { value: 'dark', label: tr('Темная') },
        ]}
      />
    </>
  );
}
