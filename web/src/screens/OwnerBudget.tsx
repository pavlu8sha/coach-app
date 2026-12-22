import { useEffect, useRef, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { ListRow, Pill, Segmented } from '../ui/components';
import { Loading } from './Message';
import { gel } from './MonthPayments';
import { tbilisiToday } from './OwnerExpenses';
import { ownerRequestKey, clearOwnerRequestKey } from '../lib/ownerRequestKey';
import { tr } from '../i18n';

// Карточка «Бюджет» мероприятия или сбора для владельца (#269, шаг 4а). Условия: docs/acceptance/owner-finance-269-event-budget-2026-12-10.md.
// Все считает сервер одним вызовом owner_event_budget (0269): клуб и пользователь в вызов не передаются; при сбое только ошибка, без частичных сумм.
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
  ['bad name', tr('Название строки: от 1 до 80 символов.')],
  ['bad amount', tr('Сумма должна быть больше нуля и не больше 10 000 000.')],
  ['bad date', tr('Дата не может быть в будущем или старше пяти лет.')],
  ['bad category', tr('Выберите категорию из списка (не архивную).')],
  ['bad method', tr('Способ оплаты: наличные или перевод.')],
  ['bad source', tr('Источник: от 1 до 120 символов.')],
  ['bad line', tr('Строка бюджета не найдена или в архиве: обновите экран.')],
  ['bad expense', tr('Расход не найден или уже отменен: обновите экран.')],
  ['bad target', tr('Мероприятие или сбор не найдены.')],
  ['bad type', tr('Тип строки менять нельзя.')],
  ['request id reused', tr('Данные изменились после неудачной попытки. Проверьте журнал и повторите.')],
  ['request id required', tr('Нужна свежая версия приложения: закройте и откройте его заново.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
// #1023: ключ операции прочего поступления (0278), общий с экраном «Прочие поступления»: одна и та же операция, один ключ
const INC_SCOPE = 'other_income';
const incWithKey = (a: Record<string, unknown>) => ({ ...a, p_request: ownerRequestKey(INC_SCOPE, a) });
const budgetErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');
const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const dev = (fact: number, plan: number, kind: 'income' | 'expense') => {
  const d = Math.round((fact - plan) * 100) / 100;
  if (d === 0) return tr('по плану');
  if (kind === 'expense') return d > 0 ? tr('перерасход {x}', { x: gel(d) }) : tr('экономия {x}', { x: gel(-d) });
  return d > 0 ? tr('выше плана на {x}', { x: gel(d) }) : tr('ниже плана на {x}', { x: gel(-d) });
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

  if (denied) return <p role="alert" className="ks-muted">{tr('Нет доступа к этому разделу.')}</p>;
  if (err) return <p role="alert" className="ks-muted">{err}</p>;
  if (!data) return <Loading />;

  const activeLines = data.lines.filter(l => !l.archived);
  const expenseLines = activeLines.filter(l => l.line_type === 'expense');
  const incomeLines = activeLines.filter(l => l.line_type === 'income');
  const other = Number(data.fact_other_income ?? 0);
  const lineName2 = (lid: string | null) => data.lines.find(l => l.id === lid)?.name ?? null;

  return (
    <section>
      <h2 className="ks-list-head"><span>{tr('Бюджет')}</span></h2>
      {!data.has_budget && <p className="ks-muted" role="note">{tr('Бюджет не составлен. Это необязательно: платежи и расходы учитываются и без него.')}</p>}
      {data.has_budget && <ListRow title={tr('Доходы')} sub={[tr('План {x} · факт {x2}', { x: gel(data.planned_income), x2: gel(data.fact_income) }), dev(data.fact_income, data.planned_income, 'income')]} end={<Pill tone="neutral">{gel(data.fact_income)}</Pill>} />}
      {!data.has_budget && <ListRow title={tr('Взносы участников')} sub={[tr('Платежи по данным кассы')]} end={<Pill tone="neutral">{gel(data.fact_income)}</Pill>} />}
      {other !== 0 && <ListRow title={tr('Прочие поступления')} sub={[tr('Внесены вручную, например спонсоры; платежи участников выше')]} end={<Pill tone="neutral">{gel(other)}</Pill>} />}
      {data.has_budget && <ListRow title={tr('Расходы')} sub={[tr('План {x} · факт {x2}', { x: gel(data.planned_expense), x2: gel(data.fact_expense) }), dev(data.fact_expense, data.planned_expense, 'expense')]} end={<Pill tone="neutral">{gel(data.fact_expense)}</Pill>} />}
      {!data.has_budget && <ListRow title={tr('Расходы')} sub={[tr('Привязанные расходы журнала')]} end={<Pill tone="neutral">{gel(data.fact_expense)}</Pill>} />}
      <ListRow title={tr('Результат без общих расходов клуба')} sub={[data.has_budget ? tr('План {x} · факт {x2}', { x: gel(data.result_plan), x2: gel(data.result_fact) }) : tr('Доходы минус привязанные расходы')]} end={<Pill tone={data.result_fact < 0 ? 'danger' : 'neutral'}>{gel(data.result_fact)}</Pill>} />
      <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('Общие расходы клуба между мероприятиями не распределяются.')}</p>

      {data.lines.length > 0 && <h2 className="ks-list-head"><span>{tr('Строки бюджета')}</span><span>{activeLines.length}</span></h2>}
      {data.lines.map(l => (
        <ListRow key={l.id} title={l.name}
          sub={[l.line_type === 'income' ? tr('Доход · план {x}{x2}', { x: gel(l.planned), x2: Number(l.fact_other ?? 0) !== 0 ? tr(' · прочие {x}', { x: gel(l.fact_other ?? 0) }) : '' }) : tr('Расход · план {x} · факт {x2}', { x: gel(l.planned), x2: gel(l.fact ?? 0) }), l.line_type === 'expense' && !l.archived ? dev(l.fact ?? 0, l.planned, 'expense') : null, l.archived ? tr('в архиве') : null].filter((x): x is string => !!x)}
          end={l.archived ? <Pill tone="neutral">{tr('Архив')}</Pill> : undefined}
          onClick={() => (l.archived ? void run(() => supabase.rpc('owner_budget_line_archive', { p_id: l.id, p_archived: false })) : openLine(l))} />
      ))}
      {data.fact_expense_no_line > 0 && <ListRow title={tr('Без статьи')} sub={[tr('Расходы мероприятия без строки бюджета')]} end={<Pill tone="neutral">{gel(data.fact_expense_no_line)}</Pill>} />}

      {data.expenses.length > 0 && <h2 className="ks-list-head"><span>{tr('Расходы мероприятия')}</span><span>{data.expenses.length}</span></h2>}
      {data.expenses.map(e => (
        <ListRow key={e.id} title={e.category_name} sub={[[fmtDate(e.spent_on), lineName2(e.line_id) ?? tr('без статьи'), e.comment].filter(Boolean).join(' · ')]}
          end={<span className="ks-btns"><Pill tone="neutral">{gel(e.amount)}</Pill><button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run(() => supabase.rpc('owner_expense_unlink', { p_expense: e.id }))}>{tr('Снять')}</button></span>} />
      ))}

      {(data.other_income ?? []).length > 0 && <h2 className="ks-list-head"><span>{tr('Прочие поступления')}</span><span>{(data.other_income ?? []).length}</span></h2>}
      {(data.other_income ?? []).map(o => (
        <ListRow key={o.id} title={o.source} sub={[[fmtDate(o.received_on), lineName2(o.line_id), o.comment].filter(Boolean).join(' · ')]} end={<Pill tone="neutral">{gel(o.amount)}</Pill>} />
      ))}

      {mode === null && (
        <div className="ks-btns" style={{ marginTop: 8 }}>
          <button type="button" className="ks-btn secondary" onClick={() => openLine(null)}>{tr('Добавить строку бюджета')}</button>
          <button type="button" className="ks-btn secondary" onClick={() => void openExpense()}>{tr('Новый расход')}</button>
          <button type="button" className="ks-btn secondary" onClick={() => void openLink()}>{tr('Привязать расход')}</button>
          <button type="button" className="ks-btn secondary" onClick={openIncome}>{tr('Прочее поступление')}</button>
        </div>
      )}

      {mode === 'line' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Название строки')}
            <input value={lineName} maxLength={80} onChange={e => setLineName(e.target.value)} />
          </label>
          {lineId === null && <Segmented mode="filter" label={tr('Тип строки')} value={lineType} onChange={setLineType} items={[{ value: 'expense', label: tr('Расход') }, { value: 'income', label: tr('Доход') }]} />}
          <label className="field">{tr('Плановая сумма, ₾')}
            <input inputMode="decimal" value={linePlan} onChange={e => setLinePlan(e.target.value)} />
          </label>
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy} onClick={() => void run(() => supabase.rpc('owner_budget_line_save', { p_kind: kind, p_target: id, p_id: lineId, p_name: lineName, p_type: lineType, p_planned: num(linePlan) }))}>{tr('Сохранить строку')}</button>
            {lineId && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run(() => supabase.rpc('owner_budget_line_archive', { p_id: lineId, p_archived: true }))}>{tr('В архив')}</button>}
            <button type="button" className="ks-btn secondary" onClick={() => setMode(null)}>{tr('Отмена')}</button>
          </div>
        </div>
      )}

      {mode === 'expense' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Категория')}
            <select value={cat} onChange={e => setCat(e.target.value)}>
              <option value="">{tr('Выберите')}</option>
              {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field">{tr('Статья бюджета')}
            <select value={expLine} onChange={e => setExpLine(e.target.value)}>
              <option value="">{tr('Без статьи')}</option>
              {expenseLines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label className="field">{tr('Дата')}<input type="date" value={spent} onChange={e => setSpent(e.target.value)} /></label>
          <label className="field">{tr('Сумма, ₾')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <label className="field">{tr('Способ оплаты')}
            <select value={method} onChange={e => setMethod(e.target.value)}><option value="Наличные">{tr('Наличные')}</option><option value="Перевод">{tr('Перевод')}</option></select>
          </label>
          <label className="field">{tr('Комментарий')}<input value={comment} maxLength={500} onChange={e => setComment(e.target.value)} /></label>
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !cat} onClick={() => void run(() => supabase.rpc('owner_event_expense_add', { p_kind: kind, p_target: id, p_line: expLine || null, p_category: cat, p_spent_on: spent, p_amount: num(amount), p_location: null, p_method: method, p_comment: comment.trim() || null }))}>{tr('Внести расход')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => setMode(null)}>{tr('Отмена')}</button>
          </div>
        </div>
      )}

      {mode === 'income' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Источник')}
            <input value={incSource} maxLength={120} placeholder={tr('Кто заплатил')} onChange={e => setIncSource(e.target.value)} />
          </label>
          {incomeLines.length > 0 && (
            <label className="field">{tr('Строка дохода')}
              <select value={incLine} onChange={e => setIncLine(e.target.value)}>
                <option value="">{tr('Без строки')}</option>
                {incomeLines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
          )}
          <label className="field">{tr('Дата')}<input type="date" value={spent} onChange={e => setSpent(e.target.value)} /></label>
          <label className="field">{tr('Сумма, ₾')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <label className="field">{tr('Способ')}
            <select value={method} onChange={e => setMethod(e.target.value)}><option value="Наличные">{tr('Наличные')}</option><option value="Перевод">{tr('Перевод')}</option></select>
          </label>
          <label className="field">{tr('Комментарий')}<input value={comment} maxLength={500} onChange={e => setComment(e.target.value)} /></label>
          <p className="ks-muted" role="note">{tr('Платежи участников повторно не вносятся: они уже в доходах.')}</p>
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !incSource.trim()} onClick={() => void run(() => supabase.rpc('owner_other_income_add', incWithKey({ p_received_on: spent, p_amount: num(amount), p_source: incSource.trim(), p_method: method, p_comment: comment.trim() || null, p_kind: kind, p_target: id, p_line: incLine || null })), () => clearOwnerRequestKey(INC_SCOPE))}>{tr('Внести поступление')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => setMode(null)}>{tr('Отмена')}</button>
          </div>
        </div>
      )}

      {mode === 'link' && (
        <div style={{ marginTop: 8 }}>
          <h2 className="ks-list-head"><span>{tr('Расходы без привязки')}</span></h2>
          {expenseLines.length > 0 && (
            <label className="field">{tr('Статья бюджета для привязки')}
              <select value={expLine} onChange={e => setExpLine(e.target.value)}>
                <option value="">{tr('Без статьи')}</option>
                {expenseLines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
          )}
          {cands === null && !formErr && <Loading />}
          {cands !== null && cands.length === 0 && <p className="ks-muted" role="note">{tr('Непривязанных расходов за последние 13 месяцев нет.')}</p>}
          {(cands ?? []).map(c => (
            <ListRow key={c.id} title={c.category_name} sub={[[fmtDate(c.spent_on), c.comment].filter(Boolean).join(' · ')]}
              end={<span className="ks-btns"><Pill tone="neutral">{gel(c.amount)}</Pill><button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void run(() => supabase.rpc('owner_expense_link', { p_expense: c.id, p_kind: kind, p_target: id, p_line: expLine || null }))}>{tr('Привязать')}</button></span>} />
          ))}
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns"><button type="button" className="ks-btn secondary" onClick={() => setMode(null)}>{tr('Закрыть')}</button></div>
        </div>
      )}
    </section>
  );
}
