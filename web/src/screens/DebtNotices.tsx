import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { errMsg } from '../lib/coach';
import { newFeeKey } from '../lib/feePay';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { useConfirm } from '../ui/ConfirmSheet';
import { Pill } from '../ui/components';
import { gel, reasonText, stateText, when, type PlanRow, type RecRow } from './DebtReminders';
import { tr } from '../i18n';

// 0455: напоминание через бота по любым долгам («Все долги»). Условия: docs/acceptance/debt-notices-2026-12-25.md.
// Кому и что уйдет, решает и пишет сервер: на экране тот же текст, что получит родитель.
interface NoticeRow extends PlanRow { text: string }
interface LogRow { reminder_id: string; created_at: string; created_by: string; kinds: string[]; bot: number; delivered: number; failed: number; manual: number; recent: number }

export const NOTICE_TPL = 'Добрый день!\nНапоминаем об оплате:\n\n{долги}\n\nИтого: {сумма}\nЕсли вы уже оплатили, напишите администратору клуба.'; // текст родителям, остается русским
const TPL_KEY = 'debtNoticeTpl';
const failText = (e: { message: string }) =>
  e.message.includes('Could not find the function') ? tr('Напоминания по всем долгам еще не установлены в базе (миграция 0455).') : errMsg(e);

function readPlan(v: unknown): NoticeRow[] {
  const { count, rows } = (v ?? {}) as { count?: unknown; rows?: unknown };
  if (!Array.isArray(rows) || count !== rows.length) throw new Error('incomplete plan');
  return (rows as (PlanRow & { message: string })[]).map(({ message, ...r }) => ({ ...r, text: message, debt: Number(r.debt) }));
}

export default function DebtNotices({ kind, onlyPlayers, refs, scope, kindLabel }: {
  kind: string; onlyPlayers: string[] | null; refs: string[] | null; scope: string; kindLabel: (k: string) => string;
}) {
  const { ask, dialog } = useConfirm();
  const [tpl, setTpl] = useState(() => { try { return localStorage.getItem(TPL_KEY) || NOTICE_TPL; } catch { return NOTICE_TPL; } });
  const [plan, setPlan] = useState<NoticeRow[] | null>(null);
  const [shownMsg, setShownMsg] = useState<number | null>(null); // строка с раскрытым текстом
  const [off, setOff] = useState<string[]>([]); // с кого сняли галочку
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [recs, setRecs] = useState<RecRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [key, setKey] = useState(newFeeKey);
  const [reload, setReload] = useState(0);
  // Ответ, пришедший после смены фильтра, текста или открытой рассылки, устарел и отбрасывается
  const gen = useRef(0);
  const openGen = useRef(0);

  useEffect(() => { gen.current++; setPlan(null); setMsg(null); setBusy(false); setKey(newFeeKey()); }, [scope]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const l = await supabase.rpc('debt_notice_log');
      if (alive) setLog(l.error || !Array.isArray(l.data) ? null : (l.data as LogRow[]));
    })();
    return () => { alive = false; };
  }, [reload]);

  const changeTpl = (v: string) => {
    gen.current++; setTpl(v); setPlan(null); setBusy(false); setKey(newFeeKey());
    try { localStorage.setItem(TPL_KEY, v); } catch { /* без сохранения текст работает на этом экране */ }
  };
  const tplOk = tpl.split('{долги}').length === 2 && tpl.length <= 1000;
  const kinds = kind ? [kind] : null;

  const load = async () => {
    const my = ++gen.current;
    setBusy(true); setMsg(null);
    const r = await supabase.rpc('debt_notice_preview', { p_kinds: kinds, p_players: onlyPlayers, p_refs: refs, tpl });
    if (my !== gen.current) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: failText(r.error) });
    try { setPlan(readPlan(r.data)); setOff([]); setShownMsg(null); setKey(newFeeKey()); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); }
  };

  const bot = plan?.filter(r => r.channel === 'bot') ?? [];
  const chosen = bot.filter(r => r.user_id && !off.includes(r.user_id));

  const send = async () => {
    if (!plan || chosen.length === 0) return;
    const my = gen.current;
    const ok = await ask({
      title: tr('Отправить напоминание через бота?'),
      lines: [[tr('Получат через бота'), String(chosen.length)], [tr('Сумма долгов'), gel(chosen.reduce((s, r) => s + r.debt, 0))], [tr('Выбрано'), scope]],
      note: tr('Сообщения уйдут родителям сразу. Кто успел оплатить, не получит сообщение: долги пересчитаются в момент отправки.'),
      confirmLabel: tr('Отправить'),
    });
    if (!ok || my !== gen.current) return;
    setBusy(true); setMsg(null);
    const r = await supabase.rpc('debt_notice_send', { p_kinds: kinds, p_players: onlyPlayers, p_refs: refs, tpl, p_users: chosen.map(x => x.user_id), req: key });
    setReload(n => n + 1);
    if (my !== gen.current) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: failText(r.error) }); // ключ прежний: повтор не отправит второе сообщение
    const d = (r.data ?? { bot: 0, manual: 0, recent: 0 }) as { bot: number; manual: number; recent: number };
    setMsg({ ok: true, text: tr('В очереди бота: {bot}. Вручную: {manual}. Уже напоминали недавно: {recent}.', { bot: d.bot, manual: d.manual, recent: d.recent }) });
    setKey(newFeeKey());
    setPlan(null);
  };

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setMsg({ ok: true, text: tr('Скопировано.') }); }
    catch { setMsg({ ok: false, text: tr('Не удалось скопировать: выделите текст вручную.') }); }
  };

  const openLog = async (id: string) => {
    const my = ++openGen.current;
    setRecs(null);
    if (open === id) return setOpen(null);
    setOpen(id);
    const r = await supabase.rpc('debt_reminder_recipients_list', { rid: id });
    if (my !== openGen.current) return;
    if (r.error) { setOpen(null); return setMsg({ ok: false, text: errMsg(r.error) }); }
    setRecs((r.data ?? []) as RecRow[]);
  };

  return (
    <details className="ks-card ks-details" style={{ marginTop: 0, paddingTop: 0 }}>
      <summary>{tr('Напомнить через бота')}</summary>
      <p className="ks-muted" style={{ margin: '0 0 8px' }}>
        {tr('Напоминание уйдет по долгам, выбранным фильтрами выше: {scope}. Родителю приходит одно сообщение со списком долгов, об одном долге не чаще раза в сутки.', { scope })}
      </p>
      <ExpandableTextarea label={tr('Текст сообщения')} rows={5} value={tpl} onChange={changeTpl} />
      <p className={tplOk ? 'ks-muted' : 'error'} style={{ fontSize: 13, margin: '4px 0 8px' }}>
        {tplOk ? tr('Вместо {a} подставится список долгов, вместо {b} сумма.', { a: '{долги}', b: '{сумма}' })
          : tr('В тексте должно быть одно {a}: туда подставится список долгов. Не больше 1000 знаков.', { a: '{долги}' })}
        {tpl !== NOTICE_TPL && <> <button type="button" className="ks-btn secondary sm" onClick={() => changeTpl(NOTICE_TPL)}>{tr('Вернуть исходный текст')}</button></>}
      </p>
      {!plan && <button type="button" className="ks-btn secondary" disabled={busy || !tplOk} onClick={() => void load()}>{busy ? tr('Загружаем…') : tr('Кому уйдет напоминание')}</button>}
      {plan && (
        <>
          {plan.length === 0 && <p className="ks-muted">{tr('Напоминать некому.')}</p>}
          {bot.length > 1 && (
            <button type="button" className="ks-btn secondary sm" onClick={() => setOff(chosen.length ? bot.map(r => r.user_id!) : [])}>
              {chosen.length ? tr('Снять все отметки') : tr('Отметить всех')}
            </button>
          )}
          {plan.map((r, i) => (
            <div key={`${r.user_id ?? 'n'}-${i}`} style={{ borderTop: '1px solid var(--ks-border)', padding: '8px 0' }}>
              <div className="ks-line">
                {r.channel === 'bot' && r.user_id ? (
                  <label className="ks-check" style={{ minWidth: 0 }}>
                    <input type="checkbox" checked={!off.includes(r.user_id)} disabled={busy}
                      onChange={e => setOff(e.target.checked ? off.filter(x => x !== r.user_id) : [...off, r.user_id!])} />
                    <span style={{ overflowWrap: 'anywhere' }}>{r.names}</span>
                  </label>
                ) : <span style={{ overflowWrap: 'anywhere' }}>{r.names}</span>}
                <Pill tone={r.channel === 'bot' ? 'success' : 'warning'}>{r.channel === 'bot' ? tr('бот') : r.channel === 'recent' ? tr('недавно') : tr('вручную')}</Pill>
              </div>
              <div className="ks-muted" style={{ fontSize: 13 }}>
                {[gel(r.debt), r.parent_name, reasonText(r)].filter(Boolean).join(' · ')}{r.channel === 'recent' && r.last_sent_at ? ` (${when(r.last_sent_at)})` : ''}
              </div>
              {r.channel !== 'recent' && (
                <button type="button" className="ks-btn secondary sm" style={{ marginTop: 4, marginRight: 8 }} aria-expanded={shownMsg === i} onClick={() => setShownMsg(shownMsg === i ? null : i)}>
                  {shownMsg === i ? tr('Свернуть') : tr('Показать сообщение')}
                </button>
              )}
              {shownMsg === i && <p style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere', margin: '6px 0', fontSize: 14 }}>{r.text}</p>}
              {r.channel === 'manual' && <button type="button" className="ks-btn secondary sm" style={{ marginTop: 4 }} onClick={() => void copy(r.text)}>{tr('Скопировать сообщение')}</button>}
            </div>
          ))}
          <div className="ks-actions" style={{ flexWrap: 'wrap', marginTop: 8 }}>
            <button type="button" className="ks-btn" disabled={busy || chosen.length === 0} onClick={() => void send()}>{tr('Отправить через бота: {n}', { n: chosen.length })}</button>
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setPlan(null)}>{tr('Свернуть')}</button>
          </div>
        </>
      )}
      {msg && <p className={msg.ok ? 'muted' : 'error'} role="status">{msg.text}</p>}
      {log && log.length > 0 && (
        <>
          <p style={{ margin: '10px 0 4px' }}><b>{tr('Последние напоминания')}</b></p>
          {log.map(l => (
            <div key={l.reminder_id} style={{ padding: '4px 0' }}>
              <button type="button" className="ks-btn secondary sm" onClick={() => void openLog(l.reminder_id)} aria-expanded={open === l.reminder_id}>
                {tr('{when}, {who}: доставлено {delivered} из {bot}', { when: when(l.created_at), who: l.created_by || '—', delivered: l.delivered, bot: l.bot })}
              </button>
              <div className="ks-muted" style={{ fontSize: 13 }}>
                {l.kinds.length ? l.kinds.map(kindLabel).join(', ') : tr('Все направления')}. {tr('Не доставлено: {failed}. Вручную: {manual}. Пропущено как недавние: {recent}.', { failed: l.failed, manual: l.manual, recent: l.recent })}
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
    </details>
  );
}
