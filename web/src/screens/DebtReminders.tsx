import { currencySign } from '../lib/currency';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { errMsg } from '../lib/coach';
import { newFeeKey } from '../lib/feePay';
import { useConfirm } from '../ui/ConfirmSheet';
import { Pill } from '../ui/components';
import { tr } from '../i18n';

// #988 (0288): напоминание должникам месяца через бота. Сервер сам решает, кому через бота, кому вручную,
// пересчитывает долги в момент отправки и не повторяет сообщение родителю чаще раза в сутки.
export interface PlanRow { user_id: string | null; parent_name: string; player_ids: string[]; names: string; debt: number; channel: 'bot' | 'manual' | 'recent'; reason: string | null; last_sent_at: string | null }
interface LogRow { reminder_id: string; created_at: string; created_by: string; template: string; bot: number; delivered: number; failed: number; manual: number; recent: number }
export interface RecRow { user_id: string | null; parent_name: string; names: string; text: string; channel: PlanRow['channel']; reason: string | null; state: string | null }

export const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`;
export const when = (iso: string) => new Date(iso).toLocaleString('ru', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const failText = (e: { message: string }) =>
  e.message.includes('Could not find the function') ? tr('Напоминания еще не установлены в базе (миграция 0288).') : errMsg(e);
const fill = (tpl: string, monthLabel: string, names: string) => tpl.replace(/\{месяц\}/g, monthLabel).replace(/\{имя\}/g, names);

export const reasonText = (r: { channel: string; reason: string | null }) =>
  r.channel === 'recent' ? tr('Уже напоминали меньше суток назад')
    : r.reason === 'notifications_off' ? tr('Родитель отключил уведомления')
    : r.reason === 'no_parent' ? tr('Родителя нет в приложении')
    : r.reason === 'no_access' ? tr('Нет действующего доступа родителя для отправки через бота')
    : '';
export const stateText = (s: string | null) =>
  s === 'sent' ? tr('доставлено') : s === 'pending' ? tr('в очереди') : s === 'skipped' ? tr('нет согласия, не отправлено') : s === 'failed' ? tr('не доставлено') : '';

export default function DebtReminders({ month, monthLabel, tpl, onlyPlayers, scope }: {
  month: string; monthLabel: string; tpl: string; onlyPlayers: string[] | null; scope: string;
}) {
  const { ask, dialog } = useConfirm();
  const [plan, setPlan] = useState<PlanRow[] | null>(null);
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [recs, setRecs] = useState<RecRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [key, setKey] = useState(newFeeKey);
  const [reload, setReload] = useState(0);
  // Ответ, пришедший после смены месяца, группы или открытой рассылки, устарел: такие ответы отбрасываются
  const gen = useRef(0);    // поколение параметров (месяц, группа); растет при каждой смене и каждом новом запросе
  const openGen = useRef(0); // то же для списка получателей рассылки

  useEffect(() => { gen.current++; openGen.current++; setPlan(null); setOpen(null); setRecs(null); setMsg(null); setBusy(false); setKey(newFeeKey()); }, [month, scope]);
  useEffect(() => {
    let alive = true;
    setLog(null);
    void (async () => {
      const l = await supabase.rpc('debt_reminder_log', { m: month });
      if (alive) setLog(l.error ? null : ((l.data ?? []) as LogRow[]));
    })();
    return () => { alive = false; };
  }, [month, reload]);

  const inScope = (r: PlanRow) => !onlyPlayers || r.player_ids.some(id => onlyPlayers.includes(id));
  const load = async () => {
    const my = ++gen.current;
    setBusy(true); setMsg(null);
    const r = await supabase.rpc('debt_reminder_preview', { m: month });
    if (my !== gen.current) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: failText(r.error) });
    setPlan(((r.data ?? []) as PlanRow[]).map(x => ({ ...x, debt: Number(x.debt) })).filter(inScope));
  };

  const send = async () => {
    if (!plan) return;
    const my = gen.current; // список на экране построен для этих месяца и группы
    const bot = plan.filter(r => r.channel === 'bot');
    const ok = await ask({
      title: tr('Отправить напоминание через бота?'),
      lines: [[tr('Получат через бота'), String(bot.length)], [tr('Вручную'), String(plan.filter(r => r.channel === 'manual').length)], [tr('Группа'), scope]],
      note: tr('Сообщения уйдут родителям сразу. Кто успел оплатить, не получит сообщение: долги пересчитаются в момент отправки.'),
      confirmLabel: tr('Отправить'),
    });
    if (!ok || my !== gen.current) return;
    setBusy(true); setMsg(null);
    const r = await supabase.rpc('debt_reminder_send', { m: month, tpl, month_label: monthLabel, only_players: onlyPlayers, req: key });
    if (my !== gen.current) return; // месяц или группу сменили во время отправки: итог относится к прежнему списку
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: failText(r.error) });
    const d = ((r.data ?? []) as { bot: number; manual: number; recent: number }[])[0] ?? { bot: 0, manual: 0, recent: 0 };
    setMsg({ ok: true, text: tr('В очереди бота: {bot}. Вручную: {manual}. Уже напоминали недавно: {recent}.', { bot: d.bot, manual: d.manual, recent: d.recent }) });
    setKey(newFeeKey());
    setPlan(null);
    setReload(n => n + 1);
  };

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setMsg({ ok: true, text: tr('Скопировано.') }); }
    catch { setMsg({ ok: false, text: tr('Не удалось скопировать: выделите текст вручную.') }); }
  };

  const openLog = async (id: string) => {
    const my = ++openGen.current;
    if (open === id) { setOpen(null); setRecs(null); return; }
    setOpen(id); setRecs(null);
    const r = await supabase.rpc('debt_reminder_recipients_list', { rid: id });
    if (my !== openGen.current) return;
    if (r.error) { setOpen(null); return setMsg({ ok: false, text: errMsg(r.error) }); }
    setRecs((r.data ?? []) as RecRow[]);
  };

  const botN = plan?.filter(r => r.channel === 'bot').length ?? 0;
  return (
    <div className="ks-card">
      <b>{tr('Напоминание через бота')}</b>
      <p className="ks-muted" style={{ margin: '6px 0 10px' }}>
        {tr('Текст берется из шаблона «Текст сообщения родителям». Родителю приходит одно сообщение, даже если долг у двоих детей. Кого нет в приложении, видно в списке: им можно скопировать текст.')}
      </p>
      {!plan && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void load()}>{tr('Кому уйдет напоминание')}</button>}
      {plan && (
        <>
          {plan.length === 0 ? <p className="ks-muted">{tr('Напоминать некому.')}</p> : (
            <>
              <p className="ks-muted" style={{ margin: '0 0 6px', whiteSpace: 'pre-line' }}>{tr('Пример: {text}', { text: fill(tpl, monthLabel, plan[0].names) })}</p>
              {plan.map((r, i) => (
                <div key={`${r.user_id ?? 'n'}-${i}`} style={{ borderTop: '1px solid var(--line, #eee)', padding: '6px 0' }}>
                  <div className="ks-line">
                    <span style={{ overflowWrap: 'anywhere' }}>{r.names}{r.parent_name ? ` · ${r.parent_name}` : ''}</span>
                    <Pill tone={r.channel === 'bot' ? 'success' : 'warning'}>{r.channel === 'bot' ? tr('бот') : r.channel === 'recent' ? tr('недавно') : tr('вручную')}</Pill>
                  </div>
                  <div className="ks-muted" style={{ fontSize: 13 }}>
                    {gel(r.debt)}{reasonText(r) ? ` · ${reasonText(r)}` : ''}{r.channel === 'recent' && r.last_sent_at ? ` (${when(r.last_sent_at)})` : ''}
                  </div>
                  {r.channel === 'manual' && <button type="button" className="ks-btn secondary sm" style={{ marginTop: 4 }} onClick={() => void copy(fill(tpl, monthLabel, r.names))}>{tr('Скопировать сообщение')}</button>}
                </div>
              ))}
            </>
          )}
          <div className="ks-actions" style={{ marginTop: 8 }}>
            <button type="button" className="ks-btn" disabled={busy || botN === 0} onClick={() => void send()}>{tr('Отправить через бота: {n}', { n: botN })}</button>
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setPlan(null)}>{tr('Свернуть')}</button>
          </div>
        </>
      )}
      {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
      {log && log.length > 0 && (
        <>
          <p style={{ margin: '10px 0 4px' }}><b>{tr('Отправленные за месяц')}</b></p>
          {log.map(l => (
            <div key={l.reminder_id} style={{ padding: '4px 0' }}>
              <button type="button" className="ks-btn secondary sm" onClick={() => void openLog(l.reminder_id)} aria-expanded={open === l.reminder_id}>
                {tr('{when}, {who}: доставлено {delivered} из {bot}', { when: when(l.created_at), who: l.created_by || '—', delivered: l.delivered, bot: l.bot })}
              </button>
              <div className="ks-muted" style={{ fontSize: 13 }}>
                {tr('Не доставлено: {failed}. Вручную: {manual}. Пропущено как недавние: {recent}.', { failed: l.failed, manual: l.manual, recent: l.recent })}
              </div>
              {open === l.reminder_id && recs && recs.map((x, i) => (
                <div key={i} className="ks-muted" style={{ fontSize: 13, paddingLeft: 8 }}>
                  {x.names}{x.parent_name ? ` · ${x.parent_name}` : ''}: {x.channel === 'bot' ? stateText(x.state) : reasonText(x)}
                </div>
              ))}
            </div>
          ))}
        </>
      )}
      {dialog}
    </div>
  );
}
