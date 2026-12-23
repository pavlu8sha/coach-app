import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { supabase } from '../lib/supabase';
import { ConfirmSheet } from '../ui/ConfirmSheet';
import { BackNav } from '../ui/nav';
import { tr } from '../i18n';
import { missingPlayerRpc, transferErrorText } from '../lib/playerTransferRpc';

// 0364: confirm only what the database previewed, under the same player and logged-in admin.
interface Preview {
  from_group_id: string | null; to_group_id: string; date: string; month_row: 'moves' | 'stays' | 'none';
  month_group_id: string | null; paid: number; jersey_reset: boolean; expectation: Record<string, unknown>; applied: boolean;
  // 0401: уже созданный абонемент следующего месяца; до миграции этих полей в ответе нет
  next_month_row?: 'moves' | 'stays' | 'none'; next_month_group_id?: string | null; next_paid?: number;
}

const addDay = (iso: string, n: number) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isId = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length > 0);
function readResult(data: unknown, apply: boolean, target: string, date: string): Preview | null {
  const v = data as Partial<Preview> | null;
  if (!v || v.applied !== apply || v.to_group_id !== target || v.date !== date ||
      !isId(v.from_group_id) || !isId(v.month_group_id) ||
      !['moves', 'stays', 'none'].includes(v.month_row ?? '') ||
      !Number.isFinite(v.paid) || typeof v.jersey_reset !== 'boolean' ||
      (v.next_month_row !== undefined && (!['moves', 'stays', 'none'].includes(v.next_month_row) || !isId(v.next_month_group_id) || !Number.isFinite(v.next_paid))) ||
      !v.expectation || typeof v.expectation !== 'object' || Array.isArray(v.expectation)) return null;
  return v as Preview;
}

export default function PlayerTransferGroup({ playerId, playerName, groups, currentGroupId, locked, openPanel, onPanelChange, onDone, onMissing, onAvailable, actorId, isActorCurrent }: {
  playerId: string; playerName: string; groups: { id: string; name: string }[]; currentGroupId: string | null;
  locked: boolean; openPanel: boolean; onPanelChange: (v: boolean) => void;
  onDone: (groupId: string, jerseyReset: boolean) => void; onMissing: () => boolean; onAvailable: () => void;
  actorId?: string; isActorCurrent?: () => boolean;
}) {
  const todayIso = tbilisiToday();
  const [since, setSince] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const [day, setDay] = useState(todayIso);
  const [preview, setPreview] = useState<{ p: Preview; actor: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeCall = useRef<{ abort: AbortController; applying: boolean } | null>(null);
  const confirming = useRef(false);
  const [confirmRequest, setConfirmRequest] = useState<{ p: Preview; actor: string } | null>(null);
  const current = useRef({ openPanel, locked, target, day, playerId, isActorCurrent });
  current.current = { openPanel, locked, target, day, playerId, isActorCurrent };

  useLayoutEffect(() => () => {
    const old = activeCall.current;
    activeCall.current = null;
    old?.abort.abort();
  }, [playerId]);

  const groupName = (id: string | null) => id === null ? tr('без группы') : groups.find(g => g.id === id)?.name ?? tr('Другая группа');
  useEffect(() => {
    if (!openPanel) return;
    let live = true;
    setSince(null);
    void (async () => {
      try {
        const r = await supabase.from('player_group_history').select('valid_from').eq('player_id', playerId).is('valid_to', null).limit(1);
        if (!live) return;
        const row = ((r.data ?? []) as { valid_from: string }[])[0];
        setSince(!r.error && row ? row.valid_from : null);
      } catch {
        // The server remains authoritative for date boundaries.
      }
    })();
    return () => { live = false; };
  }, [openPanel, playerId]);

  const min = since && since > '1970-01-02' ? (since === todayIso ? todayIso : addDay(since, 1)) : '2020-01-01';
  const inRange = day >= min && day <= todayIso;
  const confirmedPreview = preview?.p.date === day && preview.p.to_group_id === target ? preview : null;
  const close = () => {
    if (activeCall.current?.applying) return;
    if (confirming.current) { confirming.current = false; setConfirmRequest(null); return; }
    const old = activeCall.current;
    activeCall.current = null;
    old?.abort.abort();
    setBusy(false); setPreview(null); setError(null); setTarget(''); setDay(tbilisiToday());
    onPanelChange(false);
  };

  const call = async (save?: { p: Preview; actor: string }) => {
    const { target: dst, day: date, playerId: pid } = current.current;
    if (activeCall.current || !current.current.openPanel || current.current.locked || !dst || !inRange ||
        (save && (save.p.to_group_id !== dst || save.p.date !== date))) return;
    const request = { abort: new AbortController(), applying: !!save };
    activeCall.current = request;
    const valid = () => activeCall.current === request && !request.abort.signal.aborted && current.current.openPanel &&
      current.current.playerId === pid && current.current.target === dst && current.current.day === date &&
      (current.current.isActorCurrent?.() ?? true);
    setBusy(true); setError(null); setPreview(null);
    try {
      const auth = await supabase.auth.getSession();
      if (!valid()) return;
      const session = auth.data.session;
      const expected = save?.actor ?? actorId;
      if (auth.error || !session?.access_token || !session.user?.id || (expected && expected !== session.user.id)) {
        setError(tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.'));
        return;
      }
      const args = { p: pid, new_group: dst, d: date, apply: !!save, ...(save ? { p_expected: save.p.expectation } : {}) };
      const r = await supabase.rpc('player_transfer_group', args)
        .setHeader('Authorization', `Bearer ${session.access_token}`).abortSignal(request.abort.signal);
      if (!valid()) return;
      if (r.error) {
        if (!save && missingPlayerRpc(r.error, 'player_transfer_group') && onMissing()) {
          close();
          return;
        }
        setError(transferErrorText(r.error));
        return;
      }
      const result = readResult(r.data, !!save, dst, date);
      if (!result) {
        setError(save
          ? tr('Не удалось подтвердить перевод. Обновите список перед повтором.')
          : tr('Не удалось загрузить предпросмотр. Попробуйте еще раз.'));
        return;
      }
      onAvailable();
      if (save) {
        activeCall.current = null;
        setBusy(false); setTarget(''); setDay(tbilisiToday());
        onDone(result.to_group_id, result.jersey_reset);
      } else {
        setPreview({ p: result, actor: session.user.id });
      }
    } catch {
      if (valid()) setError(tr('Не удалось выполнить. Попробуйте еще раз.'));
    } finally {
      if (activeCall.current === request) { activeCall.current = null; setBusy(false); }
    }
  };

  const requestConfirmation = () => {
    if (activeCall.current || confirming.current || locked || !confirmedPreview) return;
    confirming.current = true;
    setConfirmRequest(confirmedPreview);
  };
  const cancelConfirmation = () => { confirming.current = false; setConfirmRequest(null); };
  const confirmAndApply = () => {
    if (!confirming.current || !confirmRequest) return;
    const snapshot = confirmRequest;
    cancelConfirmation();
    void call(snapshot);
  };

  if (!openPanel) return (
    <section className="ks-card" aria-label={tr('Перевод в другую группу')} style={{ marginTop: 12 }}>
      <div className="ks-btns">
        <button type="button" className="ks-btn secondary" disabled={locked} onClick={() => onPanelChange(true)}>{tr('Перевести в другую группу')}</button>
      </div>
      {locked && <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>{tr('Сначала сохраните или отмените изменения в форме.')}</p>}
    </section>
  );

  const p = confirmedPreview?.p;
  return (
    <section className="ks-card" aria-label={tr('Перевод в другую группу')} style={{ marginTop: 12 }}>
      <BackNav onBack={close} />
      <b>{tr('Перевод в другую группу')}</b>
      <p className="muted" style={{ fontSize: 13, margin: '4px 0 8px' }}>{tr('Сейчас: {x}. Все до даты перевода остается в прежней группе.', { x: groupName(currentGroupId) })}</p>
      <label className="field">
        {tr('Новая группа')}
        <select disabled={busy} value={target} onChange={e => { setTarget(e.target.value); setPreview(null); setError(null); }}>
          <option value="">{tr('Выберите группу')}</option>
          {groups.filter(g => g.id !== currentGroupId).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      </label>
      <label className="field">
        {tr('Дата перевода')}
        <input disabled={busy} type="date" min={min} max={todayIso} value={day} onChange={e => { setDay(e.target.value); setPreview(null); setError(null); }} />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      {p && (
        <div role="status">
          <p style={{ margin: '4px 0' }}>{tr('Из {x} в {x2} с {x3}.', { x: groupName(p.from_group_id), x2: groupName(p.to_group_id), x3: fmtDate(p.date) })}</p>
          {p.month_row === 'moves' && <p style={{ margin: '4px 0' }}>{tr('Абонемент за текущий месяц перейдет в {x}, платежей по нему нет.', { x: groupName(p.to_group_id) })}</p>}
          {p.month_row === 'stays' && <p style={{ margin: '4px 0' }}>{tr('За месяц уже есть операции. Абонемент остается в {x}. Итог по платежам: {n} ₾.', { x: groupName(p.month_group_id), n: p.paid })}</p>}
          {p.month_row === 'none' && <p style={{ margin: '4px 0' }}>{tr('Абонемента за текущий месяц нет.')}</p>}
          {p.next_month_row === 'moves' && <p style={{ margin: '4px 0' }}>{tr('Абонемент за следующий месяц перейдет в {x}, платежей по нему нет.', { x: groupName(p.to_group_id) })}</p>}
          {p.next_month_row === 'stays' && <p style={{ margin: '4px 0' }}>{tr('За следующий месяц уже есть операции. Абонемент остается в {x}. Итог по платежам: {n} ₾.', { x: groupName(p.next_month_group_id ?? null), n: p.next_paid })}</p>}
          {p.jersey_reset && <p className="error" style={{ margin: '4px 0' }}>{tr('Игровой номер будет снят: у новой группы другая команда.')}</p>}
        </div>
      )}
      <div className="ks-btns">
        <button type="button" className="ks-btn secondary" disabled={busy || locked || !target || !inRange} onClick={() => void call()}>{tr('Показать, что изменится')}</button>
        {p && <button type="button" className="ks-btn" disabled={busy || locked} onClick={requestConfirmation}>{tr('Перевести')}</button>}
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={close}>{tr('Отмена')}</button>
      </div>
      {confirmRequest && <ConfirmSheet
        title={tr('Перевести {x} в {x2} с {x3}?', { x: playerName, x2: groupName(confirmRequest.p.to_group_id), x3: fmtDate(confirmRequest.p.date) })}
        note={tr('Отметки и баллы до этой даты останутся в прежней группе.')}
        confirmLabel={tr('Перевести')} cancelLabel={tr('Отмена')} onConfirm={confirmAndApply} onCancel={cancelConfirmation} />}
    </section>
  );
}
