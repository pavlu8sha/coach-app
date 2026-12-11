import { useState } from 'react';
import { useNav, useSubEntry } from '../nav';
import { errMsg } from '../lib/coach';
import type { PendingConsent } from '../lib/linkRequests';
import { supabase } from '../lib/supabase';
import { Avatar } from '../ui/components';
import Privacy from './Privacy';
import { tr } from '../i18n';

// Запрос подтвержден, но доступ к ребенку открывается только после согласия родителя на обработку данных (новая модель согласий, #238).
// Принять согласие может только сам родитель: accept_consent(ребенок, тип, версия). Текст правил открывается по ссылке (экран Privacy).
export default function ConsentAccept({ items, onDone, embedded = false }: { items: PendingConsent[]; onDone: () => void; embedded?: boolean }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nav = useNav();
  const policy = Boolean(useSubEntry('policy')); // политика — запись стека: галочка остается
  const names = items.map(i => i.full_name).join(', ');

  const accept = async () => {
    if (!agreed || busy) return;
    setError(null);
    setBusy(true);
    try {
      // по каждому ребенку; первый сбой останавливает, принятое остается принятым, повтор безопасен
      for (const i of items) {
        const r = await supabase.rpc('accept_consent', { p: i.player_id, t: 'data_processing', ver: i.version_id });
        if (r.error) return setError(errMsg(r.error));
      }
      onDone();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  // Кнопка всегда внутри карточки согласия: нативная кнопка Telegram стоит под нижним меню, далеко от карточки (#1044, пункт 1).

  if (policy) return <Privacy onBack={() => nav.back()} />;
  const H = embedded ? 'h2' : 'h1';
  const Wrap = embedded ? 'section' : 'main'; // embedded: блок над карточками уже подключенных детей
  return (
    <Wrap className={embedded ? 'ks-card' : 'page'}>
      <div className="ks-state">
        <H>{tr('Примите согласие')}</H>
        <p className="muted">{items.length > 1 ? tr('Администратор подтвердил запрос. Чтобы детей можно было увидеть в приложении, нужно ваше согласие на обработку данных.') : tr('Администратор подтвердил запрос. Чтобы ребенка можно было увидеть в приложении, нужно ваше согласие на обработку данных.')}</p>
      </div>
      {items.map(i => (
        <div className="ks-row" key={i.player_id}>
          <Avatar name={i.full_name} />
          <span className="ks-row-main">
            <span className="ks-row-title">{i.full_name}</span>
            {i.group_name && <span className="ks-row-sub">{i.group_name}</span>}
          </span>
        </div>
      ))}
      <div className="ks-consent">
        <label className="check agree">
          <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} aria-label={tr('Согласие на обработку данных: {names}', { names })} />
          <span>
            {tr('Я соглашаюсь с')}{' '}
            <button type="button" className="link-btn" onClick={() => nav.push('policy')}>{tr('правилами обработки персональных данных')}</button>
            {' '}{items.length > 1 ? tr('и даю согласие на обработку данных детей.') : tr('и даю согласие на обработку данных ребенка.')}
          </span>
        </label>
        {!agreed && <p className="muted note">{tr('Отметьте согласие, чтобы продолжить.')}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="ks-btn" style={{ marginTop: 12 }} disabled={busy || !agreed} onClick={() => void accept()}>
          {busy ? tr('Принимаю…') : tr('Принять согласие')}
        </button>
      </div>
    </Wrap>
  );
}
