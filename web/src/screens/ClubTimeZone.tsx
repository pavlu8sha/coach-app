import { useCallback, useEffect, useState } from 'react';
import { useDirtyGuard } from '../nav';
import { clubZoneSaved, readClubCurrency } from '../lib/clubCurrency';
import { ZONES, clubLocal, clubZone, deviceZone, zoneCity } from '../lib/clubTime';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';

// «Часовой пояс» в «Настройках клуба» (миграция 0428, docs/CLUB_TIME_ZONE_ACCEPTANCE.md Э4). Можно ли менять, решает сервер.
const clock = (zone: string) => clubLocal(new Date(), deviceZone(zone) ?? undefined).slice(11, 16);

export default function ClubTimeZone({ clubId, onSaved }: { clubId: string; onSaved: () => void }) {
  const [state, setState] = useState<{ zone: string; canChange: boolean } | null>(null);
  const [failed, setFailed] = useState<'missing' | 'error' | null>(null);
  const [zone, setZone] = useState(clubZone);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    setFailed(null);
    const r = await readClubCurrency();
    if (!r.state) return setFailed(r.missing ? 'missing' : 'error');
    if (!r.state.timeZone) return setFailed('missing');
    setState({ zone: r.state.timeZone, canChange: r.state.canChangeZone });
    setZone(r.state.timeZone);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDirtyGuard(!!state && zone !== state.zone);
  if (failed === 'missing') return null; // 0428 еще не применена

  const save = async () => {
    if (busy || !state) return;
    setBusy(true);
    setMsg(null);
    let error: { code?: string } | null;
    try {
      ({ error } = await supabase.rpc('club_time_zone_set', { p_club: clubId, p_zone: zone }));
    } catch {
      error = {};
    }
    setBusy(false);
    setAsking(false);
    if (error) {
      setMsg({ ok: false, text: error.code === '55000' ? tr('В клубе уже есть занятия, матчи или оплаты, поэтому часовой пояс меняет только владелец приложения: напишите нам.') : tr('Не удалось сохранить.') });
      if (error.code === '55000') void load();
      return;
    }
    clubZoneSaved(zone);
    setState({ ...state, zone });
    setMsg({ ok: true, text: tr('Сохранено. Время в приложении показано по часам этого города.') });
    onSaved();
  };

  return (
    <section className="ks-card" aria-labelledby="club-zone-title">
      <h3 id="club-zone-title" className="ks-section-title" style={{ marginTop: 0 }}>{tr('Часовой пояс')}</h3>
      {failed ? (
        <p role="alert" className="error">{tr('Не удалось загрузить часовой пояс.')} <button type="button" className="link-btn" onClick={() => void load()}>{tr('Повторить')}</button></p>
      ) : (
        <>
          <label className="field">{tr('Время клуба по городу')}
            <select value={zone} disabled={!state?.canChange || busy} onChange={e => { setZone(e.target.value); setAsking(false); setMsg(null); }}>
              {[...new Set([...Object.keys(ZONES), zone])].map(z => <option key={z} value={z}>{zoneCity(z)}</option>)}
            </select>
          </label>
          <p className="muted" style={{ margin: '8px 0 0' }}>{tr('Сейчас там {t}.', { t: clock(zone) })} {state && !state.canChange
            ? tr('В клубе уже есть занятия, матчи или оплаты, поэтому часовой пояс меняет только владелец приложения: напишите нам.')
            : tr('Выберите до первых занятий. Если вашего города нет, подойдет город с тем же временем.')}</p>
          {state?.canChange && !asking && (
            <button type="button" className="ks-btn" style={{ marginTop: 10 }} disabled={zone === state.zone} onClick={() => setAsking(true)}>{tr('Сохранить')}</button>
          )}
          {asking && (
            <div role="group" aria-label={tr('Подтверждение')} style={{ marginTop: 10 }}>
              <p style={{ margin: 0 }}>{tr('Считать время клуба по городу «{x}»?', { x: zoneCity(zone) })}</p>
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
