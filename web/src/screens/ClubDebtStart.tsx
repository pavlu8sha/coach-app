import { useCallback, useEffect, useRef, useState } from 'react';
import { useDirtyGuard } from '../nav';
import { clubDebtStartSaved, clubDebtStartScope, readClubDebtStart, type ClubDebtStartState } from '../lib/clubDebtStart';
import { gel } from '../lib/clubEvents';
import { clubDay } from '../lib/clubTime';
import { DEBT_START_DEFAULT } from '../lib/debtSeason';
import { monthYear } from '../lib/monthYear';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';

// «Начало долгов по абонементам» в «Настройках клуба» (миграция 0486, #1107). Перед сохранением сервер считает, что станет с долгами.
interface Sum { debt: number; players: number }
interface Preview { from: string; month: string; now: Sum; after: Sum }
const back = (m: string) => { const [y, n] = m.split('-').map(Number); return n === 1 ? `${y - 1}-12-01` : `${y}-${String(n - 1).padStart(2, '0')}-01`; };
/** Месяцы для выбора: от текущего назад на год, но не меньше чем до обычного и до выбранного начала. */
export function debtStartMonths(today: string, chosen: string): string[] {
  const out: string[] = [];
  for (let m = `${today.slice(0, 7)}-01`; out.length < 13 || m >= DEBT_START_DEFAULT || m >= chosen; m = back(m)) out.push(m);
  return out;
}
const sum = (v: unknown): Sum | null => {
  const d = v as { debt?: unknown; players?: unknown } | null;
  const debt = Number(d?.debt), players = Number(d?.players);
  return d && d.debt !== null && d.debt !== undefined && Number.isFinite(debt) && Number.isInteger(players) ? { debt, players } : null;
};

export default function ClubDebtStart({ clubId, onSaved }: { clubId: string; onSaved: () => void }) {
  const [state, setState] = useState<ClubDebtStartState | null>(null);
  const [failed, setFailed] = useState<'missing' | 'error' | null>(null);
  const [month, setMonth] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const ask = useRef(0); // ответ на прежний выбор не показываем
  const load = useCallback(async () => {
    setFailed(null);
    const r = await readClubDebtStart();
    if (!r.state) return setFailed(r.missing ? 'missing' : 'error');
    setState(r.state);
    setMonth(r.state.month);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDirtyGuard(!!state && month !== state.month);
  if (failed === 'missing') return null; // 0486 еще не применена

  const check = async () => {
    if (busy || !state) return;
    const n = ++ask.current;
    setBusy(true);
    setMsg(null);
    let got: Preview | null = null;
    try {
      const { data, error } = await supabase.rpc('club_debt_start_preview', { p_club: clubId, p_month: month });
      const d = data as { debt_start?: unknown; now?: unknown; after?: unknown } | null;
      const now = sum(d?.now), after = sum(d?.after);
      if (!error && typeof d?.debt_start === 'string' && now && after) got = { from: d.debt_start, month, now, after };
    } catch { /* сообщение ниже */ }
    if (n !== ask.current) return;
    setBusy(false);
    if (got) setPreview(got);
    else setMsg({ ok: false, text: tr('Не удалось посчитать долги. Ничего не изменилось, попробуйте еще раз.') });
  };
  const save = async () => {
    if (busy || !preview) return;
    const scope = clubDebtStartScope();
    setBusy(true);
    setMsg(null);
    let error: { code?: string } | null;
    try {
      ({ error } = await supabase.rpc('club_debt_start_set', { p_club: clubId, p_month: preview.month, p_expected: preview.from }));
    } catch {
      error = {};
    }
    if (scope !== clubDebtStartScope()) return; // за это время сменился пользователь или клуб: ответ относится не к этому экрану
    setBusy(false);
    setPreview(null);
    if (error) {
      setMsg({ ok: false, text: error.code === '55000' ? tr('Месяц уже изменил другой администратор. Проверьте долги еще раз.') : tr('Не удалось сохранить.') });
      if (error.code === '55000') void load();
      return;
    }
    clubDebtStartSaved(preview.month, scope);
    setState({ month: preview.month, canChange: true });
    setMsg({ ok: true, text: tr('Сохранено. Долги считаются с месяца: {m}.', { m: monthYear(preview.month) }) });
    onSaved();
  };

  return (
    <section className="ks-card" aria-labelledby="club-debt-start-title">
      <h3 id="club-debt-start-title" className="ks-section-title" style={{ marginTop: 0 }}>{tr('Начало долгов по абонементам')}</h3>
      {failed ? (
        <p role="alert" className="error">{tr('Не удалось загрузить месяц.')} <button type="button" className="link-btn" onClick={() => void load()}>{tr('Повторить')}</button></p>
      ) : state && (
        <>
          <label className="field">{tr('Считать долги с месяца')}
            <select value={month} disabled={!state.canChange || busy} onChange={e => { ask.current += 1; setMonth(e.target.value); setPreview(null); setMsg(null); }}>
              {debtStartMonths(clubDay(new Date()), state.month).map(m => <option key={m} value={m}>{monthYear(m)}</option>)}
            </select>
          </label>
          <p className="muted" style={{ margin: '8px 0 0' }}>{tr('Месяцы раньше выбранного в долги не попадают. Платежи и отчеты о деньгах не меняются.')}</p>
          {state.canChange && !preview && (
            <button type="button" className="ks-btn" style={{ marginTop: 10 }} disabled={busy || month === state.month} onClick={() => void check()}>{tr('Посмотреть, что изменится')}</button>
          )}
          {preview && (
            <div role="group" aria-label={tr('Подтверждение')} style={{ marginTop: 10 }}>
              <p style={{ margin: 0 }}>{tr('Долги сейчас: {x}, игроков: {n}.', { x: gel(preview.now.debt), n: preview.now.players })}</p>
              <p style={{ margin: '4px 0 0' }}><b>{tr('После смены: {x}, игроков: {n}.', { x: gel(preview.after.debt), n: preview.after.players })}</b></p>
              <p className="muted" style={{ margin: '4px 0 0' }}>{tr('Родители сразу увидят новые суммы, если показ долга включен.')}</p>
              <button type="button" className="ks-btn" style={{ marginTop: 10 }} disabled={busy} onClick={() => void save()}>{tr('Считать с месяца: {m}', { m: monthYear(preview.month) })}</button>
              <button type="button" className="link-btn" style={{ marginTop: 8 }} disabled={busy} onClick={() => setPreview(null)}>{tr('Отмена')}</button>
            </div>
          )}
        </>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'error'} style={{ margin: '8px 0 0' }}>{msg.text}</p>}
    </section>
  );
}
