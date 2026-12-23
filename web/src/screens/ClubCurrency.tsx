import { useCallback, useEffect, useState } from 'react';
import { useDirtyGuard } from '../nav';
import { CURRENCIES, currency, isCurrency, type CurrencyCode } from '../lib/currency';
import { clubCurrencySaved, readClubCurrency, type ClubCurrencyState } from '../lib/clubCurrency';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';

// «Валюта клуба» в «Настройках клуба» (миграция 0423, docs/CLUB_CURRENCY_ACCEPTANCE.md Э4). Можно ли менять, решает сервер.
const title = (c: CurrencyCode) => `${tr(CURRENCIES[c].name)}, ${CURRENCIES[c].sign}`;

export default function ClubCurrency({ clubId, onSaved }: { clubId: string; onSaved: () => void }) {
  const [state, setState] = useState<ClubCurrencyState | null>(null);
  const [failed, setFailed] = useState<'missing' | 'error' | null>(null);
  const [code, setCode] = useState<CurrencyCode>(currency);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    setFailed(null);
    const r = await readClubCurrency();
    if (!r.state) return setFailed(r.missing ? 'missing' : 'error');
    setState(r.state);
    setCode(r.state.currency);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDirtyGuard(!!state && code !== state.currency);
  if (failed === 'missing') return null; // 0423 еще не применена

  const save = async () => {
    if (busy || !state) return;
    setBusy(true);
    setMsg(null);
    let error: { code?: string } | null;
    try {
      ({ error } = await supabase.rpc('club_currency_set', { p_club: clubId, p_currency: code }));
    } catch {
      error = {};
    }
    setBusy(false);
    setAsking(false);
    if (error) {
      setMsg({ ok: false, text: error.code === '55000' ? tr('В клубе уже есть начисления или оплаты, поэтому валюту изменить нельзя.') : tr('Не удалось сохранить.') });
      if (error.code === '55000') void load();
      return;
    }
    clubCurrencySaved(code);
    setState({ ...state, currency: code });
    setMsg({ ok: true, text: tr('Сохранено. Проверьте цены и взносы: числа остались прежними, поменялась только валюта.') });
    onSaved();
  };

  return (
    <section className="ks-card" aria-labelledby="club-currency-title">
      <h3 id="club-currency-title" className="ks-section-title" style={{ marginTop: 0 }}>{tr('Валюта клуба')}</h3>
      {failed ? (
        <p role="alert" className="error">{tr('Не удалось загрузить валюту клуба.')} <button type="button" className="link-btn" onClick={() => void load()}>{tr('Повторить')}</button></p>
      ) : (
        <>
          <label className="field">{tr('Все суммы в приложении')}
            <select value={code} disabled={!state?.canChange || busy} onChange={e => { if (isCurrency(e.target.value)) { setCode(e.target.value); setAsking(false); setMsg(null); } }}>
              {(Object.keys(CURRENCIES) as CurrencyCode[]).map(c => <option key={c} value={c}>{title(c)}</option>)}
            </select>
          </label>
          <p className="muted" style={{ margin: '8px 0 0' }}>{state && !state.canChange
            ? tr('В клубе уже есть начисления или оплаты, поэтому валюту изменить нельзя.')
            : tr('Выберите до первых начислений и оплат: потом изменить валюту нельзя. Пересчета по курсу нет.')}</p>
          {state?.canChange && !asking && (
            <button type="button" className="ks-btn" style={{ marginTop: 10 }} disabled={code === state.currency} onClick={() => setAsking(true)}>{tr('Сохранить')}</button>
          )}
          {asking && (
            <div role="group" aria-label={tr('Подтверждение')} style={{ marginTop: 10 }}>
              <p style={{ margin: 0 }}>{tr('Показывать все суммы в валюте «{x}»?', { x: title(code) })}</p>
              <button type="button" className="ks-btn" style={{ marginTop: 10 }} disabled={busy} onClick={() => void save()}>{tr('Да, изменить')}</button>
              <button type="button" className="link-btn" style={{ marginTop: 8 }} disabled={busy} onClick={() => setAsking(false)}>{tr('Отмена')}</button>
            </div>
          )}
        </>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'error'} style={{ margin: '8px 0 0' }}>{msg.text}</p>}
    </section>
  );
}
