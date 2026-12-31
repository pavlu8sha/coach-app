import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useConfirm } from '../ui/ConfirmSheet';
import { errMsg } from '../lib/coach';
import { tr } from '../i18n';

interface Drift { source_type: string; source_id: string; changes: number }
interface Exc { kind: string; source_id: string; event_date: string; player_id?: string }
interface Report { fix: boolean; checked: number; changes: number; drift: Drift[]; exceptions: Exc[] }

const SOURCE: Record<string, string> = { group_session: tr('Групповое занятие'), individual: tr('Индивидуальное'), goalkeeper: tr('Вратарское'), extra: tr('Дополнительное'), match: tr('Матч'), series_bonus: tr('Серия'), homework: tr('Домашнее задание') };
const KIND: Record<string, string> = {
  match_without_score: tr('Матч без счета: баллы не начислены'),
  ledger_without_group: tr('Начисление без группы'),
  match_without_ratings: tr('Матч: у сыгравших нет оценки тренера, баллы не начислены'),
  match_without_best: tr('Матч: не выбран лучший игрок'),
};
const ruDate = (d: string) => d.slice(0, 10).split('-').reverse().join('.');

// Для администратора: сверка нового журнала баллов (#18) с занятиями, матчами и сериями. Проверка ничего не меняет; исправление запускается отдельно.
export default function PointsCheck() {
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [rep, setRep] = useState<Report | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (fix: boolean) => {
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('points_consistency', { fix });
    setBusy(false);
    if (r.error) {
      return setMsg({ ok: false, text: r.error.message.includes('Could not find the function') ? tr('Сверка еще не установлена в базе (миграция 0127).') : r.error.message.includes('forbidden') ? tr('Нет прав: сверка доступна только администратору.') : errMsg(r.error) });
    }
    const data = r.data as Report;
    setRep(data);
    if (fix) setMsg({ ok: true, text: tr('Исправлено записей: {changes}. Проверено источников: {checked}.', { changes: data.changes, checked: data.checked }) });
  };

  const askFix = async () => {
    if (!(await ask({ title: tr('Исправить журнал баллов?'), note: tr('Журнал будет приведен к занятиям и матчам. Старые строки останутся в истории со статусом «исправлено».'), confirmLabel: tr('Исправить') }))) return;
    await run(true);
  };

  return (
    <main className="page">
      <h1>{tr('Сверка баллов')}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>
        {tr('Сравнивает журнал баллов с отметками, матчами и сериями. Расхождения бывают после правок в базе вручную. Проверка ничего не меняет.')}
      </p>
      {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
      <div className="ks-btns">
        <button type="button" className="ks-btn" disabled={busy} onClick={() => void run(false)}>{busy ? tr('Проверяем…') : tr('Проверить')}</button>
      </div>
      {rep && !rep.fix && (
        <section className="ks-card" style={{ marginTop: 12 }}>
          <h2>{rep.changes === 0 ? tr('Расхождений нет') : tr('Расхождений: {changes}', { changes: rep.changes })}</h2>
          <p className="muted">{tr('Проверено источников: {checked}', { checked: rep.checked })}</p>
          {rep.drift.map(d => (
            <p key={d.source_type + d.source_id}>{SOURCE[d.source_type] ?? d.source_type}{tr(': изменений {n}', { n: d.changes })}</p>
          ))}
          {rep.changes > 0 && <button type="button" className="ks-btn" disabled={busy} onClick={() => void askFix()}>{tr('Исправить журнал')}</button>}
        </section>
      )}
      {rep && rep.exceptions.length > 0 && (
        <section className="ks-card" style={{ marginTop: 12 }}>
          <h2>{tr('Исключения')}</h2>
          {rep.exceptions.map(e => (
            <p key={e.kind + e.source_id}>{KIND[e.kind] ?? e.kind} · {ruDate(e.event_date)}</p>
          ))}
        </section>
      )}
      {dialog}
    </main>
  );
}
