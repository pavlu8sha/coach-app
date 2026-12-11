import { useEffect, useRef, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { ListRow, Pill, Segmented } from '../ui/components';
import { Loading } from './Message';
import { gel } from './MonthPayments';
import { tbilisiToday } from './OwnerExpenses';
import { ownerRequestKey, clearOwnerRequestKey } from '../lib/ownerRequestKey';

// Карточка «Бюджет» мероприятия или сбора для владельца (#269, шаг 4а). Условия: docs/acceptance/owner-finance-269-event-budget-2026-12-10.md.
// Всё считает сервер одним вызовом owner_event_budget (0269): клуб и пользователь в вызов не передаются; при сбое только ошибка, без частичных сумм.
interface Line { id: string; name: string; line_type: 'income' | 'expense'; planned: number; archived: boolean; fact: number | null; fact_other?: number | null }
interface Oth { id: string; received_on: string; amount: number; source: string; comment: string | null; line_id: string | null }
interface Exp { id: string; spent_on: string; amount: number; category_name: string; comment: string | null; line_id: string | null }
interface Card {
  has_budget: boolean; planned_income: number; planned_expense: number; fact_income: number; fact_expense: number; fact_expense_no_line: number; fact_other_income?: number; other_income?: Oth[];
  result_plan: number; result_fact: number; lines: Line[]; expenses: Exp[];
}
interface Cat { id: string; name: string; archived_at: string | null }
interface Cand { id: string; spent_on: string; amount: number; category_name: string; comment: string | null }
type Kind = 'event' | 'camp';
type Mode = null | 'line' | 'expense' | 'link' | 'income';

const ERR: [string, string][] = [
  ['bad name', 'Название строки: от 1 до 80 символов.'],
  ['bad amount', 'Сумма должна быть больше нуля и не больше 10 000 000.'],
  ['bad date', 'Дата не может быть в будущем или старше пяти лет.'],
  ['bad category', 'Выберите категорию из списка (не архивную).'],
  ['bad method', 'Способ оплаты: наличные или перевод.'],
  ['bad source', 'Источник: от 1 до 120 символов.'],
  ['bad line', 'Строка бюджета не найдена или в архиве: обновите экран.'],
  ['bad expense', 'Расход не найден или уже отменён: обновите экран.'],
  ['bad target', 'Мероприятие или сбор не найдены.'],
  ['bad type', 'Тип строки менять нельзя.'],
  ['request id reused', 'Данные изменились после неудачной попытки. Проверьте журнал и повторите.'],
  ['request id required', 'Нужна свежая версия приложения: закройте и откройте его заново.'],
  ['network', 'Нет связи. Попробуйте ещё раз.'],
];
// #1023: ключ операции прочего поступления (0278), общий с экраном «Прочие поступления»: одна и та же операция, один ключ
const INC_SCOPE = 'other_income';
const incWithKey = (a: Record<string, unknown>) => ({ ...a, p_request: ownerRequestKey(INC_SCOPE, a) });
const budgetErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? 'Не получилось. Попробуйте ещё раз.';
const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const dev = (fact: number, plan: number, kind: 'income' | 'expense') => {
  const d = Math.round((fact - plan) * 100) / 100;
  if (d === 0) return 'по плану';
  if (kind === 'expense') return d > 0 ? `перерасход ${gel(d)}` : `экономия ${gel(-d)}`;
  return d > 0 ? `выше плана на ${gel(d)}` : `ниже плана на ${gel(-d)}`;
};

export default function OwnerBudget({ kind, id }: { kind: Kind; id: string }) {
  const [data, setData] = useState<Card | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [bump, setBump] = useState(0);
  const [mode, setMode] = useState<Mode>(null);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const token = useRef(0);
  const lock = useRef(false); // синхронная защита от двойного нажатия: state busy обновляется только при следующей отрисовке
  // форма строки
  const [lineId, setLineId] = useState<string | null>(null);
  const [lineName, setLineName] = useState('');
  const [lineType, setLineType] = useState<'income' | 'expense'>('expense');
  const [linePlan, setLinePlan] = useState('');
  // форма расхода
  const [cats, setCats] = useState<Cat[]>([]);
  const [cat, setCat] = useState('');
  const [spent, setSpent] = useState(tbilisiToday());
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('Наличные');
  const [comment, setComment] = useState('');
  const [expLine, setExpLine] = useState('');
  const [incSource, setIncSource] = useState('');
  const [incLine, setIncLine] = useState('');
  const [cands, setCands] = useState<Cand[] | null>(null);

  useEffect(() => {
    const my = ++token.current;
    setErr(null); setDenied(false); setData(null);
    void (async () => {
      try {
        const r = await supabase.rpc('owner_event_budget', { p_kind: kind, p_id: id });
        if (my !== token.current) return;
        if (r.error) { if (isForbidden(r.error)) setDenied(true); else setErr(budgetErr(r.error.message)); return; }
        setData(r.data as Card);
      } catch { if (my === token.current) setErr(budgetErr('network')); }
    })();
  }, [kind, id, bump]);

  const run = async (call: () => PromiseLike<{ error: { message: string } | null }>, done?: () => void) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setFormErr(null);
    try {
      const r = await call();
      if (r.error) setFormErr(budgetErr(r.error.message)); else { done?.(); setMode(null); setBump(b => b + 1); }
    } catch { setFormErr(budgetErr('network')); } finally { lock.current = false; setBusy(false); }
  };

  const openLine = (l: Line | null) => {
    setLineId(l?.id ?? null); setLineName(l?.name ?? ''); setLineType(l?.line_type ?? 'expense'); setLinePlan(l ? String(l.planned) : ''); setFormErr(null); setMode('line');
  };
  const openExpense = async () => {
    setCat(''); setSpent(tbilisiToday()); setAmount(''); setMethod('Наличные'); setComment(''); setExpLine(''); setFormErr(null); setMode('expense');
    if (cats.length === 0) {
      const r = await supabase.rpc('owner_expense_categories');
      if (!r.error) setCats(((r.data ?? []) as Cat[]).filter(c => !c.archived_at));
    }
  };
  const openIncome = () => {
    setSpent(tbilisiToday()); setAmount(''); setMethod('Перевод'); setComment(''); setIncSource(''); setIncLine(''); setFormErr(null); setMode('income');
  };
  const openLink = async () => {
    setCands(null); setExpLine(''); setFormErr(null); setMode('link');
    const to = tbilisiToday();
    const from = new Date(Date.parse(to) - 395 * 86400000).toISOString().slice(0, 10);
    const r = await supabase.rpc('owner_budget_expense_candidates', { p_from: from, p_to: to });
    if (r.error) setFormErr(budgetErr(r.error.message)); else setCands((r.data ?? []) as Cand[]);
  };

  if (denied) return <p role="alert" className="ks-muted">Нет доступа к этому разделу.</p>;
  if (err) return <p role="alert" className="ks-muted">{err}</p>;
  if (!data) return <Loading />;

  const activeLines = data.lines.filter(l => !l.archived);
  const expenseLines = activeLines.filter(l => l.line_type === 'expense');
  const incomeLines = activeLines.filter(l => l.line_type === 'income');
  const other = Number(data.fact_other_income ?? 0);
  const lineName2 = (lid: string | null) => data.lines.find(l => l.id === lid)?.name ?? null;

  return (
    <section>
      <h2 className="ks-list-head"><span>Бюджет</span></h2>
      {!data.has_budget && <p className="ks-muted" role="note">Бюджет не составлен. Это необязательно: платежи и расходы учитываются и без него.</p>}
      {data.has_budget && <ListRow title="Доходы" sub={[`План ${gel(data.planned_income)} · факт ${gel(data.fact_income)}`, dev(data.fact_income, data.planned_income, 'income')]} end={<Pill tone="neutral">{gel(data.fact_income)}</Pill>} />}
      {!data.has_budget && <ListRow title="Взносы участников" sub={['Платежи по данным кассы']} end={<Pill tone="neutral">{gel(data.fact_income)}</Pill>} />}
      {other !== 0 && <ListRow title="Прочие поступления" sub={['Внесены вручную, например спонсоры; платежи участников выше']} end={<Pill tone="neutral">{gel(other)}</Pill>} />}
      {data.has_budget && <ListRow title="Расходы" sub={[`План ${gel(data.planned_expense)} · факт ${gel(data.fact_expense)}`, dev(data.fact_expense, data.planned_expense, 'expense')]} end={<Pill tone="neutral">{gel(data.fact_expense)}</Pill>} />}
      {!data.has_budget && <ListRow title="Расходы" sub={['Привязанные расходы журнала']} end={<Pill tone="neutral">{gel(data.fact_expense)}</Pill>} />}
      <ListRow title="Результат без общих расходов клуба" sub={[data.has_budget ? `План ${gel(data.result_plan)} · факт ${gel(data.result_fact)}` : 'Доходы минус привязанные расходы']} end={<Pill tone={data.result_fact < 0 ? 'danger' : 'neutral'}>{gel(data.result_fact)}</Pill>} />
      <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>Общие расходы клуба между мероприятиями не распределяются.</p>

      {data.lines.length > 0 && <h2 className="ks-list-head"><span>Строки бюджета</span><span>{activeLines.length}</span></h2>}
      {data.lines.map(l => (
        <ListRow key={l.id} title={l.name}
          sub={[l.line_type === 'income' ? `Доход · план ${gel(l.planned)}${Number(l.fact_other ?? 0) !== 0 ? ` · прочие ${gel(l.fact_other ?? 0)}` : ''}` : `Расход · план ${gel(l.planned)} · факт ${gel(l.fact ?? 0)}`, l.line_type === 'expense' && !l.archived ? dev(l.fact ?? 0, l.planned, 'expense') : null, l.archived ? 'в архиве' : null].filter((x): x is string => !!x)}
          end={l.archived ? <Pill tone="neutral">Архив</Pill> : undefined}
          onClick={() => (l.archived ? void run(() => supabase.rpc('owner_budget_line_archive', { p_id: l.id, p_archived: false })) : openLine(l))} />
      ))}
      {data.fact_expense_no_line > 0 && <ListRow title="Без статьи" sub={['Расходы мероприятия без строки бюджета']} end={<Pill tone="neutral">{gel(data.fact_expense_no_line)}</Pill>} />}

      {data.expenses.length > 0 && <h2 className="ks-list-head"><span>Расходы мероприятия</span><span>{data.expenses.length}</span></h2>}
      {data.expenses.map(e => (
        <ListRow key={e.id} title={e.category_name} sub={[[fmtDate(e.spent_on), lineName2(e.line_id) ?? 'без статьи', e.comment].filter(Boolean).join(' · ')]}
          end={<span className="ks-btns"><Pill tone="neutral">{gel(e.amount)}</Pill><button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run(() => supabase.rpc('owner_expense_unlink', { p_expense: e.id }))}>Снять</button></span>} />
      ))}

      {(data.other_income ?? []).length > 0 && <h2 className="ks-list-head"><span>Прочие поступления</span><span>{(data.other_income ?? []).length}</span></h2>}
      {(data.other_income ?? []).map(o => (
        <ListRow key={o.id} title={o.source} sub={[[fmtDate(o.received_on), lineName2(o.line_id), o.comment].filter(Boolean).join(' · ')]} end={<Pill tone="neutral">{gel(o.amount)}</Pill>} />
      ))}

      {mode === null && (
        <div className="ks-btns" style={{ marginTop: 8 }}>
          <button type="button" className="ks-btn secondary" onClick={() => openLine(null)}>Добавить строку бюджета</button>
          <button type="button" className="ks-btn secondary" onClick={() => void openExpense()}>Новый расход</button>
          <button type="button" className="ks-btn secondary" onClick={() => void openLink()}>Привязать расход</button>
          <button type="button" className="ks-btn secondary" onClick={openIncome}>Прочее поступление</button>
        </div>
      )}

      {mode === 'line' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">Название строки
            <input value={lineName} maxLength={80} onChange={e => setLineName(e.target.value)} />
          </label>
          {lineId === null && <Segmented label="Тип строки" value={lineType} onChange={setLineType} items={[{ value: 'expense', label: 'Расход' }, { value: 'income', label: 'Доход' }]} />}
          <label className="field">Плановая сумма, ₾
            <input inputMode="decimal" value={linePlan} onChange={e => setLinePlan(e.target.value)} />
          </label>
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy} onClick={() => void run(() => supabase.rpc('owner_budget_line_save', { p_kind: kind, p_target: id, p_id: lineId, p_name: lineName, p_type: lineType, p_planned: num(linePlan) }))}>Сохранить строку</button>
            {lineId && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run(() => supabase.rpc('owner_budget_line_archive', { p_id: lineId, p_archived: true }))}>В архив</button>}
            <button type="button" className="ks-btn secondary" onClick={() => setMode(null)}>Отмена</button>
          </div>
        </div>
      )}

      {mode === 'expense' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">Категория
            <select value={cat} onChange={e => setCat(e.target.value)}>
              <option value="">Выберите</option>
              {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field">Статья бюджета
            <select value={expLine} onChange={e => setExpLine(e.target.value)}>
              <option value="">Без статьи</option>
              {expenseLines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label className="field">Дата<input type="date" value={spent} onChange={e => setSpent(e.target.value)} /></label>
          <label className="field">Сумма, ₾<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <label className="field">Способ оплаты
            <select value={method} onChange={e => setMethod(e.target.value)}><option>Наличные</option><option>Перевод</option></select>
          </label>
          <label className="field">Комментарий<input value={comment} maxLength={500} onChange={e => setComment(e.target.value)} /></label>
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !cat} onClick={() => void run(() => supabase.rpc('owner_event_expense_add', { p_kind: kind, p_target: id, p_line: expLine || null, p_category: cat, p_spent_on: spent, p_amount: num(amount), p_location: null, p_method: method, p_comment: comment.trim() || null }))}>Внести расход</button>
            <button type="button" className="ks-btn secondary" onClick={() => setMode(null)}>Отмена</button>
          </div>
        </div>
      )}

      {mode === 'income' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">Источник
            <input value={incSource} maxLength={120} placeholder="Кто заплатил" onChange={e => setIncSource(e.target.value)} />
          </label>
          {incomeLines.length > 0 && (
            <label className="field">Строка дохода
              <select value={incLine} onChange={e => setIncLine(e.target.value)}>
                <option value="">Без строки</option>
                {incomeLines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
          )}
          <label className="field">Дата<input type="date" value={spent} onChange={e => setSpent(e.target.value)} /></label>
          <label className="field">Сумма, ₾<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <label className="field">Способ
            <select value={method} onChange={e => setMethod(e.target.value)}><option>Наличные</option><option>Перевод</option></select>
          </label>
          <label className="field">Комментарий<input value={comment} maxLength={500} onChange={e => setComment(e.target.value)} /></label>
          <p className="ks-muted" role="note">Платежи участников повторно не вносятся: они уже в доходах.</p>
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !incSource.trim()} onClick={() => void run(() => supabase.rpc('owner_other_income_add', incWithKey({ p_received_on: spent, p_amount: num(amount), p_source: incSource.trim(), p_method: method, p_comment: comment.trim() || null, p_kind: kind, p_target: id, p_line: incLine || null })), () => clearOwnerRequestKey(INC_SCOPE))}>Внести поступление</button>
            <button type="button" className="ks-btn secondary" onClick={() => setMode(null)}>Отмена</button>
          </div>
        </div>
      )}

      {mode === 'link' && (
        <div style={{ marginTop: 8 }}>
          <h2 className="ks-list-head"><span>Расходы без привязки</span></h2>
          {expenseLines.length > 0 && (
            <label className="field">Статья бюджета для привязки
              <select value={expLine} onChange={e => setExpLine(e.target.value)}>
                <option value="">Без статьи</option>
                {expenseLines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
          )}
          {cands === null && !formErr && <Loading />}
          {cands !== null && cands.length === 0 && <p className="ks-muted" role="note">Непривязанных расходов за последние 13 месяцев нет.</p>}
          {(cands ?? []).map(c => (
            <ListRow key={c.id} title={c.category_name} sub={[[fmtDate(c.spent_on), c.comment].filter(Boolean).join(' · ')]}
              end={<span className="ks-btns"><Pill tone="neutral">{gel(c.amount)}</Pill><button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run(() => supabase.rpc('owner_expense_link', { p_expense: c.id, p_kind: kind, p_target: id, p_line: expLine || null }))}>Привязать</button></span>} />
          ))}
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns"><button type="button" className="ks-btn secondary" onClick={() => setMode(null)}>Закрыть</button></div>
        </div>
      )}
    </section>
  );
}
