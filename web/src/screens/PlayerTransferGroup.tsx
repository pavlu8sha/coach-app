import { useEffect, useState } from 'react';
import { errMsg, fmtDate } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { supabase } from '../lib/supabase';
import { useConfirm } from '../ui/ConfirmSheet';
import { BackNav } from '../ui/nav';
import { tr } from '../i18n';

// Перевод игрока в другую группу (миграция 0364, docs/PLAYER_GROUP_TRANSFER_ACCEPTANCE.md, П1-П7).
// Дата от дня после начала текущей группы до сегодня (Тбилиси); все до даты остается в старой группе.
interface Preview { from_group_id: string | null; to_group_id: string; date: string; month_row: 'moves' | 'stays' | 'none'; paid: number; ops: number; state: string; jersey_reset: boolean }

const addDay = (iso: string, n: number) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// «Функции в базе нет» (0364 не применена): только PGRST202 или точное сообщение про эту функцию
const errText = (e: unknown): string => { try { return JSON.stringify(e) ?? ''; } catch { return ''; } };
const missing = (e: unknown): boolean => {
  if (e && typeof e === 'object' && (e as { code?: unknown }).code === 'PGRST202') return true;
  let m = '';
  try { m = JSON.stringify(e) ?? ''; } catch { /* считаем обычной ошибкой */ }
  return m.includes('Could not find the function public.player_transfer_group');
};

export default function PlayerTransferGroup({ playerId, playerName, groups, currentGroupId, locked, onDone, onMissing }: {
  playerId: string; playerName: string; groups: { id: string; name: string }[]; currentGroupId: string | null;
  locked: boolean; onDone: () => void; onMissing: () => void;
}) {
  const { ask, dialog } = useConfirm();
  const todayIso = tbilisiToday();
  const [openPanel, setOpenPanel] = useState(false);
  const [since, setSince] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const [day, setDay] = useState(todayIso);
  const [preview, setPreview] = useState<{ p: Preview; target: string; day: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = (id: string | null) => groups.find(g => g.id === id)?.name ?? tr('без группы');

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const r = await supabase.from('player_group_history').select('valid_from').eq('player_id', playerId).is('valid_to', null).limit(1);
        if (!live) return;
        const row = ((r.data ?? []) as { valid_from: string }[])[0];
        setSince(!r.error && row ? row.valid_from : null);
      } catch (e) {
        console.error('PlayerTransferGroup.history', e);
      }
    })();
    return () => { live = false; };
  }, [playerId]);

  const min = since && since > '1970-01-02' ? addDay(since, 1) : '2020-01-01';
  const inRange = day >= min && day <= todayIso;
  const fresh = preview && preview.target === target && preview.day === day ? preview : null;
  const close = () => { setOpenPanel(false); setPreview(null); setError(null); setTarget(''); setDay(todayIso); };

  const call = async (apply: boolean) => {
    setBusy(true);
    setError(null);
    try {
      // применение привязано к предпросмотру: сервер сравнивает токен состояния (группа, месяц, операции оплаты) с текущим
      const r = await supabase.rpc('player_transfer_group', { p: playerId, new_group: target, d: day, apply, ...(apply && fresh ? { expect: fresh.p.state } : {}) });
      if (r.error) {
        if (missing(r.error)) { onMissing(); return; }
        if (/state changed|preview required/i.test(errText(r.error))) {
          setPreview(null);
          setError(tr('Данные изменились. Нажмите «Показать, что изменится» и проверьте перевод заново.'));
          return;
        }
        console.error('player_transfer_group', r.error);
        setError(errMsg(r.error));
        return;
      }
      if (apply) { onDone(); return; }
      setPreview({ p: r.data as Preview, target, day });
    } catch (e) {
      console.error('PlayerTransferGroup.call', e);
      setError(tr('Не удалось выполнить. Попробуйте еще раз.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmAndApply = async () => {
    if (busy) return;
    const ok = await ask({
      title: tr('Перевести {x} в {x2} с {x3}?', { x: playerName, x2: name(target), x3: fmtDate(day) }),
      note: tr('Отметки и баллы до этой даты останутся в прежней группе.'),
      confirmLabel: tr('Перевести'),
      cancelLabel: tr('Отмена'),
    });
    if (ok) await call(true);
  };

  if (!openPanel) {
    return (
      <section className="ks-card" aria-label={tr('Перевод в другую группу')} style={{ marginTop: 12 }}>
        <div className="ks-btns">
          <button type="button" className="ks-btn secondary" disabled={locked} onClick={() => setOpenPanel(true)}>{tr('Перевести в другую группу')}</button>
        </div>
        {locked && <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>{tr('Сначала сохраните или отмените изменения в форме.')}</p>}
        {dialog}
      </section>
    );
  }

  const p = fresh ? fresh.p : null;
  return (
    <section className="ks-card" aria-label={tr('Перевод в другую группу')} style={{ marginTop: 12 }}>
      <BackNav onBack={close} />
      <b>{tr('Перевод в другую группу')}</b>
      <p className="muted" style={{ fontSize: 13, margin: '4px 0 8px' }}>{tr('Сейчас: {x}. Все до даты перевода остается в прежней группе.', { x: name(currentGroupId) })}</p>
      <label className="field">
        {tr('Новая группа')}
        <select value={target} onChange={e => { setTarget(e.target.value); setPreview(null); setError(null); }}>
          <option value="">{tr('Выберите группу')}</option>
          {groups.filter(g => g.id !== currentGroupId).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      </label>
      <label className="field">
        {tr('Дата перевода')}
        <input type="date" min={min} max={todayIso} value={day} onChange={e => { setDay(e.target.value); setPreview(null); setError(null); }} />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      {p && (
        <div role="status">
          <p style={{ margin: '4px 0' }}>{tr('Из {x} в {x2} с {x3}.', { x: name(p.from_group_id), x2: name(p.to_group_id), x3: fmtDate(p.date) })}</p>
          {p.month_row === 'moves' && <p style={{ margin: '4px 0' }}>{tr('Абонемент за текущий месяц перейдет в {x}, операций оплаты по нему нет.', { x: name(p.to_group_id) })}</p>}
          {p.month_row === 'stays' && <p style={{ margin: '4px 0' }}>{tr('По абонементу за текущий месяц есть операции оплаты ({x}, итого {x2} ₾): месяц остается в {x3}, доплачивать его нужно там.', { x: p.ops, x2: p.paid, x3: name(p.from_group_id) })}</p>}
          {p.month_row === 'none' && <p style={{ margin: '4px 0' }}>{tr('Абонемента за текущий месяц нет.')}</p>}
          {p.jersey_reset && <p className="error" style={{ margin: '4px 0' }}>{tr('Игровой номер будет снят: у новой группы другая команда.')}</p>}
        </div>
      )}
      <div className="ks-btns">
        <button type="button" className="ks-btn secondary" disabled={busy || !target || !inRange} onClick={() => void call(false)}>{tr('Показать, что изменится')}</button>
        {p && <button type="button" className="ks-btn" disabled={busy} onClick={() => void confirmAndApply()}>{tr('Перевести')}</button>}
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={close}>{tr('Отмена')}</button>
      </div>
      {dialog}
    </section>
  );
}
