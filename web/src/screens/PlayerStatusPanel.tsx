import { useEffect, useState } from 'react';
import { coachError, fmtDate, today } from '../lib/coach';
import { statusLabel, statusTone, type PlayerStatus } from '../lib/playerStatus';
import { supabase } from '../lib/supabase';
import { Pill } from '../ui/components';
import { tr } from '../i18n';

interface LogRow { status: PlayerStatus; on_date: string; until_on: string | null; comment: string | null }
type Mode = PlayerStatus | null;

const HINT: Record<PlayerStatus, string> = {
  paused: tr('Плату за паузу не берем. Игрок не попадает в отметки и новые матчи, в списке должников не показывается. История и баллы сохраняются.'),
  inactive: tr('Бывший игрок не попадает в отметки и новые матчи, его нельзя записать на занятия, сборы и заказ экипировки, в должниках не показывается. История, баллы, платежи и доступ родителя к истории сохраняются.'),
  active: tr('Игрок возвращается в отметки и списки группы. Это та же запись: история сохраняется.'),
};
const TITLE: Record<PlayerStatus, string> = { paused: tr('Поставить на паузу'), inactive: tr('Перевести в бывшие'), active: tr('Вернуть в клуб') };
const REASON_ERROR = tr('Укажите причину ухода: от 3 до 200 символов.');

// Что осталось у игрока в будущем (player_exit_preview, 0340): показывается в форме ухода, сам перевод ничего не отменяет.
type Preview = Record<'individual' | 'extra' | 'waitlist' | 'regular_slots' | 'matches' | 'camps' | 'events', number>;
const PREVIEW_LABEL: [keyof Preview, string][] = [
  ['individual', tr('индивидуальные')], ['extra', tr('доп. тренировки')], ['waitlist', tr('лист ожидания')], ['regular_slots', tr('регулярный слот')],
  ['matches', tr('матчи')], ['camps', tr('сборы')], ['events', tr('мероприятия')],
];
function previewText(p: Preview): string {
  const parts = PREVIEW_LABEL.filter(([k]) => Number(p[k]) > 0).map(([k, l]) => `${l} ${Number(p[k])}`);
  return parts.length === 0 ? tr('Будущих записей нет.') : tr('Осталось в будущем: {x}. Перевод их не отменяет: снимите вручную, если нужно.', { x: parts.join(', ') });
}

// Статус игрока в карточке: текущий статус с датами, смена (пауза, уход, возвращение) и история. Меняет администратор (player_set_status, миграция 0104).
export default function PlayerStatusPanel({ playerId, status, onChanged }: { playerId: string; status: PlayerStatus; externalId?: string | null; onChanged: (s: PlayerStatus) => void }) {
  const [log, setLog] = useState<LogRow[]>([]);
  const [mode, setMode] = useState<Mode>(null);
  const [date, setDate] = useState(today());
  const [until, setUntil] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [dates, setDates] = useState<{ starts_on: string | null; ends_on: string | null }>({ starts_on: null, ends_on: null });
  const [preview, setPreview] = useState<{ ok: true; text: string } | { ok: false } | null>(null);

  // предпросмотр будущих записей при открытии формы ухода; ответ прежнего игрока или закрытой формы не применяется
  useEffect(() => {
    if (mode !== 'inactive') { setPreview(null); return; }
    let alive = true;
    setPreview(null);
    Promise.resolve(supabase.rpc('player_exit_preview', { p: playerId })).then(r => {
      if (!alive) return;
      setPreview(r.error || !r.data ? { ok: false } : { ok: true, text: previewText(r.data as Preview) });
    }, () => { if (alive) setPreview({ ok: false }); });
    return () => { alive = false; };
  }, [mode, playerId]);

  useEffect(() => {
    void supabase.from('player_status_log').select('status, on_date, until_on, comment').eq('player_id', playerId).order('on_date', { ascending: false }).order('created_at', { ascending: false }).limit(30).then(r => {
      // без миграции 0104 таблицы нет: история просто не показывается
      if (!r.error) setLog((r.data ?? []) as LogRow[]);
    });
  }, [playerId, reload]);

  // даты из старого приложения лежат в players.starts_on / ends_on (без журнала): показываем их, пока журнал пуст
  useEffect(() => {
    void supabase.from('players').select('starts_on, ends_on').eq('id', playerId).maybeSingle().then(r => {
      if (!r.error && r.data) setDates(r.data as { starts_on: string | null; ends_on: string | null });
    });
  }, [playerId, reload, status]);

  const open = (m: PlayerStatus) => { setMode(m); setDate(today()); setUntil(''); setNote(''); setError(null); };
  const save = async () => {
    if (!mode) return;
    if (mode === 'paused' && until && until < date) return setError(tr('Дата возвращения раньше даты начала паузы.'));
    const reason = note.trim();
    if (mode === 'inactive' && (reason.length < 3 || reason.length > 200)) return setError(REASON_ERROR);
    setBusy(true);
    setError(null);
    const r = await supabase.rpc('player_set_status', { p: playerId, s: mode, d: date, until: mode === 'paused' && until ? until : null, note: note.trim() || null });
    setBusy(false);
    if (r.error) return setError(r.error.message.includes('reason required') || r.error.message.includes('reason too long') ? REASON_ERROR : coachError(r.error.message));
    onChanged(mode);
    setMode(null);
    setReload(n => n + 1);
  };

  const last = log[0];
  const fromLog = last && last.status === status ? `${tr('с {x}', { x: fmtDate(last.on_date) })}${status === 'paused' && last.until_on ? tr(', вернется {x}', { x: fmtDate(last.until_on) }) : ''}` : '';
  // 01.09.2026 в старой таблице стоит у большинства по умолчанию, а начало позже ухода противоречиво: такую дату начала не показываем
  const startShown = dates.starts_on && dates.starts_on !== '2026-09-01' && !(dates.ends_on && dates.ends_on < dates.starts_on) ? dates.starts_on : null;
  const legacy = [startShown ? tr('занимался с {x}', { x: fmtDate(startShown) }) : '', status === 'inactive' && dates.ends_on ? tr('ушел {x}', { x: fmtDate(dates.ends_on) }) : ''].filter(Boolean).join(', ');
  const detail = fromLog || legacy;

  return (
    <section aria-label={tr('Статус игрока')} style={{ margin: '8px 0 12px' }}>
      <p style={{ margin: '0 0 8px' }}>
        <Pill tone={statusTone(status)} dot>{statusLabel(status)}</Pill>
        {detail && <span className="muted" style={{ marginLeft: 8 }}>{detail}</span>}
      </p>
      {!mode && (
        <div className="two" style={{ alignItems: 'stretch' }}>
          {status === 'active' && <button type="button" className="ks-btn secondary" onClick={() => open('paused')}>{TITLE.paused}</button>}
          {status !== 'inactive' && <button type="button" className="ks-btn secondary" onClick={() => open('inactive')}>{TITLE.inactive}</button>}
          {status !== 'active' && <button type="button" className="ks-btn secondary" onClick={() => open('active')}>{TITLE.active}</button>}
        </div>
      )}
      {mode && (
        <div className="ks-card" aria-label={TITLE[mode]}>
          <p className="ks-label">{TITLE[mode]}</p>
          <label className="ks-label" htmlFor="ps-date">{mode === 'paused' ? tr('Пауза с') : mode === 'inactive' ? tr('Дата ухода') : tr('Дата возвращения')}</label>
          <input id="ps-date" className="ks-input" type="date" value={date} onChange={e => setDate(e.target.value)} />
          {mode === 'paused' && (
            <>
              <label className="ks-label" htmlFor="ps-until">{tr('Вернется (необязательно)')}</label>
              <input id="ps-until" className="ks-input" type="date" value={until} onChange={e => setUntil(e.target.value)} />
            </>
          )}
          <label className="ks-label" htmlFor="ps-note">{mode === 'inactive' ? tr('Причина ухода') : tr('Комментарий (необязательно)')}</label>
          <input id="ps-note" className="ks-input" value={note} onChange={e => setNote(e.target.value)} maxLength={200} required={mode === 'inactive'} />
          {mode === 'inactive' && (
            <p className={preview && !preview.ok ? 'error' : 'muted'} style={{ fontSize: 13, margin: '8px 0', minHeight: 18 }} aria-live="polite">
              {preview === null ? tr('Проверяю будущие записи…') : preview.ok ? preview.text : tr('Не удалось проверить будущие записи игрока.')}
            </p>
          )}
          <p className="muted" style={{ fontSize: 13, margin: '8px 0' }}>{HINT[mode]}</p>
          {error && <p className="error">{error}</p>}
          <button type="button" className="ks-btn" disabled={busy || !date} onClick={() => void save()}>{tr('Сохранить')}</button>
          <div style={{ height: 8 }} />
          <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setMode(null)}>{tr('Отмена')}</button>
        </div>
      )}
      {log.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary className="muted">{tr('История статуса ({n})', { n: log.length })}</summary>
          {log.map((l, i) => (
            <p key={i} className="muted" style={{ fontSize: 13, margin: '4px 0' }}>
              {fmtDate(l.on_date)} · {statusLabel(l.status)}{l.until_on ? tr(', вернется {x}', { x: fmtDate(l.until_on) }) : ''}{l.comment ? ` · ${l.comment}` : ''}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
