import { useState } from 'react';
import { lang, setLang, type Lang } from '../i18n';
import { Segmented } from './components';

/**
 * Переключатель языка интерфейса. Названия языков пишутся на самих языках,
 * чтобы их узнал человек, который не читает текущий язык.
 */
export default function LangSwitch({ open }: { open?: (url: string) => void }) {
  // Язык меняется сразу, не дожидаясь перезагрузки страницы (Я15).
  const [cur, setCur] = useState<Lang>(lang);
  return (
    <>
      <p className="ks-label">Язык / Language / ენა</p>
      <Segmented mode="filter"
        label="Язык / Language / ენა"
        value={cur}
        onChange={(v: Lang) => { if (v !== cur) { setCur(v); setLang(v, open); } }}
        items={[
          { value: 'ru', label: 'Русский' },
          { value: 'en', label: 'English' },
          { value: 'ka', label: 'ქართული' },
        ]}
      />
    </>
  );
}
