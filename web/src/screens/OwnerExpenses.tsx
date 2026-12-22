import { useEffect, useRef, useState } from 'react';
import { locationOptions, useBranchNames } from '../lib/branches';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { Loading } from './Message';
import { gel, monthIso, monthName } from './MonthPayments';
import { lastDay } from './OwnerIncome';
import { ownerRequestKey, clearOwnerRequestKey } from '../lib/ownerRequestKey';
import { tr } from '../i18n';

// Экран владельца клуба (#269, шаг 1): журнал фактических расходов. Условия: docs/acceptance/owner-finance-269-expenses-2026-12-04.md.
// Данные и право доступа дает сервер (owner_expense_*; 0250): клуб и пользователь в вызов не передаются.
interface Cat { id: string; name: string; archived_at: string | null; expense_count: number }
interface Exp { id: string; category_id: string; category_name: string; spent_on: string; amount: number; location: string | null; method: string | null; comment: string | null; voided: boolean; void_reason: string | null }
interface Sum {
  total_sum: number; count: number;
  by_category: { category_id: string; name: string; total_sum: number; count: number }[];
  by_location: { location: string | null; total_sum: number; count: number }[];
  by_method: { method: string; total_sum: number; count: number }[];
}
interface Tpl { id: string; name: string; category_id: string; category_name: string; category_archived: boolean; amount: number | null; location: string | null; method: string | null; comment: string | null; archived_at: string | null; used_count: number }
interface TplForm { id: string | null; name: string; category: string; amount: string; location: string; method: string; comment: string }
interface Form { template: string; id: string | null; category: string; spent_on: string; amount: string; location: string; method: string; comment: string }

/** Календарный день Asia/Tbilisi: по нему сервер проверяет дату расхода (0250), а не по часовому поясу устройства. */
export const tbilisiToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tbilisi' });
const PAGE = 50;
const METHODS = ['Наличные', 'Перевод']; // значения из базы, подпись через tr()
const ERR: [string, string][] = [
  ['bad amount', tr('Сумма должна быть больше нуля и не больше 10 000 000.')],
  ['bad date', tr('Дата не может быть в будущем или старше пяти лет.')],
  ['bad category', tr('Выберите категорию из списка (не архивную).')],
  ['bad method', tr('Способ оплаты: наличные или перевод.')],
  ['bad comment', tr('Комментарий не длиннее 500 символов.')],
  ['bad location', tr('Филиал слишком длинный.')],
  ['bad name', tr('Название категории: от 1 до 60 символов.')],
  ['duplicate', tr('Такой шаблон или категория уже есть.')],
  ['bad template', tr('Шаблон не найден или в архиве: обновите экран.')],
  ['template used', tr('По шаблону уже вносились расходы: его можно только отправить в архив.')],
  ['reason required', tr('Укажите причину отмены (до 300 символов).')],
  ['voided', tr('Расход уже отменен.')],
  ['not found', tr('Запись не найдена: обновите экран.')],
  ['ambiguous club', tr('У владельца несколько клубов: раздел пока не поддерживает такой случай.')],
  ['bad period', tr('Период указан неверно.')],
  ['request id reused', tr('Данные изменились после неудачной попытки. Проверьте журнал и повторите.')],
  ['request id required', tr('Нужна свежая версия приложения: закройте и откройте его заново.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
const KEY_SCOPE = 'expense';
const expErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');
const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const monthsBack = () => {
  const out: string[] = [];
  const [y, m] = tbilisiToday().split('-').map(Number); // месяцы по календарю Asia/Tbilisi, как и сервер
  for (let i = 0; i < 13; i++) out.push(monthIso(new Date(y, m - 1 - i, 1)));
  return out;
};
const blank = (cat: string): Form => ({ template: '', id: null, category: cat, spent_on: tbilisiToday(), amount: '', location: '', method: '', comment: '' });
const blankTpl = (cat: string): TplForm => ({ id: null, name: '', category: cat, amount: '', location: '', method: '', comment: '' });
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));

export default function OwnerExpenses() {
  const branchNames = useBranchNames();
  const [month, setMonth] = useNavState('oe.month', tbilisiToday().slice(0, 8) + '01');
  const [catFilter, setCatFilter] = useNavState('oe.cat', '');
  const [showVoided, setShowVoided] = useNavState('oe.voided', false);
  const [sum, setSum] = useState<Sum | null>(null);
  const [list, setList] = useState<{ total: number; items: Exp[] } | null>(null);
  const [cats, setCats] = useState<Cat[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [bump, setBump] = useState(0);
  const [form, setForm] = useState<Form | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [voidId, setVoidId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [catPanel, setCatPanel] = useState(false);
  const [newCat, setNewCat] = useState('');
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [more, setMore] = useState(false);
  const [tpls, setTpls] = useState<Tpl[]>([]);
  const [tplFailed, setTplFailed] = useState(false);
  const [tplPanel, setTplPanel] = useState(false);
  const [tplForm, setTplForm] = useState<TplForm | null>(null);
  const [tplErr, setTplErr] = useState<string | null>(null);
  const token = useRef(0);
  const from = month;
  const to = lastDay(month);
  const reload = () => setBump(b => b + 1);

  useEffect(() => {
    const my = ++token.current; // ответ на прежний период или фильтр не затирает свежий
    setErr(null); setDenied(false); setSum(null); setList(null);
    void (async () => {
      try {
        const [s, l, c, tp] = await Promise.all([
          supabase.rpc('owner_expense_summary', { p_from: from, p_to: to }),
          supabase.rpc('owner_expense_list', { p_from: from, p_to: to, p_category: catFilter || null, p_location: null, p_include_voided: showVoided, p_limit: PAGE, p_offset: 0 }),
          supabase.rpc('owner_expense_categories'),
          // сбой шаблонов (в том числе сетевой) не должен прятать журнал расходов
          Promise.resolve(supabase.rpc('owner_expense_templates', { p_for_entry: false })).catch(() => ({ data: null, error: { message: 'network' } })),
        ]);
        if (my !== token.current) return;
        const bad = s.error ?? l.error ?? c.error;
        if (bad) { if (isForbidden(bad)) setDenied(true); else setErr(expErr(bad.message)); return; }
        setSum(s.data as Sum); setList(l.data as { total: number; items: Exp[] }); setCats(c.data as Cat[]);
        setTplFailed(Boolean(tp.error)); setTpls(tp.error ? [] : ((tp.data as Tpl[] | null) ?? []));
      } catch {
        if (my === token.current) setErr(expErr('network'));
      }
    })();
  }, [from, to, catFilter, showVoided, bump]);

  const loadMore = async () => {
    if (!list) return;
    const my = token.current;
    setMore(true);
    try {
      const l = await supabase.rpc('owner_expense_list', { p_from: from, p_to: to, p_category: catFilter || null, p_location: null, p_include_voided: showVoided, p_limit: PAGE, p_offset: list.items.length });
      if (my !== token.current) return;
      if (l.error) return setErr(expErr(l.error.message));
      const next = l.data as { total: number; items: Exp[] };
      setList({ total: next.total, items: [...list.items, ...next.items] });
    } catch {
      if (my === token.current) setErr(expErr('network'));
    } finally {
      if (my === token.current) setMore(false);
    }
  };

  const active = (cats ?? []).filter(c => !c.archived_at);
  const call = async (name: string, args: Record<string, unknown>, ok: () => void, onErr: (t: string) => void) => {
    setBusy(true);
    try {
      const r = await supabase.rpc(name, args);
      if (r.error) onErr(expErr(r.error.message)); else { ok(); reload(); }
    } catch { onErr(expErr('network')); } finally { setBusy(false); }
  };

  const save = () => {
    if (!form || busy) return;
    const amount = num(form.amount);
    if (!(amount > 0)) return;
    const base = { p_category: form.category || null, p_spent_on: form.spent_on, p_amount: amount, p_location: form.location || null, p_method: form.method || null, p_comment: form.comment.trim() || null };
    const name = form.id ? 'owner_expense_update' : form.template ? 'owner_expense_add_from_template' : 'owner_expense_add';
    const plain = form.id ? { p_id: form.id, ...base } : form.template ? { p_template: form.template, ...base } : base;
    // #1023: новый расход уходит с ключом операции (0278); правка ключа не требует
    const args = form.id ? plain : { ...plain, p_request: ownerRequestKey(KEY_SCOPE, { name, ...plain }) };
    void call(name, args, () => { if (!form.id) clearOwnerRequestKey(KEY_SCOPE); setForm(null); setFormErr(null); }, setFormErr);
  };
  const doVoid = () => {
    if (!voidId || !reason.trim() || busy) return;
    void call('owner_expense_void', { p_id: voidId, p_reason: reason.trim() }, () => { setVoidId(null); setReason(''); setFormErr(null); }, setFormErr);
  };
  const saveCat = (id: string | null, name: string, done: () => void) => {
    if (!name.trim() || busy) return;
    void call('owner_expense_category_save', { p_id: id, p_name: name.trim() }, done, setFormErr);
  };

  useEffect(() => {
    if (tplForm && !tplForm.id && !tplForm.category && active.length > 0) setTplForm({ ...tplForm, category: active[0].id });
  }, [tplForm, active]);

  const entryTpls = tpls.filter(t => !t.archived_at && !t.category_archived);
  const pickTemplate = (id: string) => {
    if (!form) return;
    const t = entryTpls.find(x => x.id === id);
    if (!t) { setForm({ ...form, template: '' }); return; }
    setForm({ ...form, template: t.id, category: t.category_id, amount: t.amount == null ? '' : String(t.amount), location: t.location ?? '', method: t.method ?? '', comment: t.comment ?? '', spent_on: tbilisiToday() });
  };
  const saveTpl = () => {
    if (!tplForm || busy || !tplForm.name.trim() || !tplForm.category) return;
    const amount = tplForm.amount.trim() ? num(tplForm.amount) : null;
    if (amount !== null && !(amount > 0)) return;
    void call('owner_expense_template_save', { p_id: tplForm.id, p_name: tplForm.name.trim(), p_category: tplForm.category, p_amount: amount, p_location: tplForm.location || null, p_method: tplForm.method || null, p_comment: tplForm.comment.trim() || null },
      () => { setTplForm(null); setTplErr(null); }, setTplErr);
  };
  const startEdit = (e: Exp) => { setFormErr(null); setVoidId(null); setForm({ template: '', id: e.id, category: e.category_id, spent_on: e.spent_on, amount: String(e.amount), location: e.location ?? '', method: e.method ?? '', comment: e.comment ?? '' }); };
  const m1 = month.slice(0, 8) + '01';

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>{tr('Расходы')}</h1>
      <label className="field">{tr('Месяц')}
        <select value={m1} onChange={e => setMonth(e.target.value)}>
          {[...new Set([...monthsBack(), m1])].sort().reverse().map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      </label>

      {denied && <p role="alert" className="ks-muted">{tr('Нет доступа к этому разделу.')}</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {!denied && !err && !(sum && list && cats) && <Loading />}

      {sum && list && cats && !denied && (
        <>
          <div className="ks-btns" style={{ marginTop: 8 }}>
            <button type="button" className="ks-btn" onClick={() => { setFormErr(null); setVoidId(null); setForm(blank(active[0]?.id ?? '')); }}>{tr('Добавить расход')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => setCatPanel(v => !v)}>{tr('Категории')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => setTplPanel(v => !v)}>{tr('Шаблоны')}</button>
          </div>

          {tplPanel && (
            <>
              <h2 className="ks-list-head"><span>{tr('Шаблоны')}</span></h2>
              {tplFailed && <p className="ks-muted" role="note">{tr('Шаблоны сейчас недоступны, журнал расходов работает как обычно.')}</p>}
              {!tplFailed && (
                <>
                  <button type="button" className="ks-btn secondary" onClick={() => { setTplErr(null); setTplForm(blankTpl(active[0]?.id ?? '')); }}>{tr('Новый шаблон')}</button>
                  {tpls.length === 0 && <p className="ks-muted" role="note">{tr('Шаблонов пока нет.')}</p>}
                  {tpls.map(t => (
                    <div key={t.id}>
                      <ListRow title={t.name}
                        sub={[[t.archived_at ? tr('В архиве') : null, t.category_archived ? tr('{name} (категория в архиве)', { name: t.category_name }) : t.category_name, t.location, t.method && tr(t.method)].filter(Boolean).join(' · '), tr('Расходов по шаблону: {n}', { n: t.used_count })]}
                        end={t.amount == null ? undefined : <Pill tone="neutral">{gel(t.amount)}</Pill>} />
                      <div className="ks-btns">
                        <button type="button" className="ks-btn secondary sm" aria-label={tr('Изменить шаблон {name}', { name: t.name })} onClick={() => { setTplErr(null); setTplForm({ id: t.id, name: t.name, category: t.category_id, amount: t.amount == null ? '' : String(t.amount), location: t.location ?? '', method: t.method ?? '', comment: t.comment ?? '' }); }}>{tr('Изменить')}</button>
                        <button type="button" className="ks-btn secondary sm" disabled={busy} aria-label={tr('{x} шаблон {name}', { x: t.archived_at ? tr('Вернуть') : tr('В архив'), name: t.name })}
                          onClick={() => void call('owner_expense_template_archive', { p_id: t.id, p_archived: !t.archived_at }, () => setTplErr(null), setTplErr)}>{t.archived_at ? tr('Вернуть') : tr('В архив')}</button>
                        {t.used_count === 0 && (
                          <button type="button" className="ks-btn secondary sm" disabled={busy} aria-label={tr('Удалить шаблон {name}', { name: t.name })}
                            onClick={() => void call('owner_expense_template_delete', { p_id: t.id }, () => setTplErr(null), setTplErr)}>{tr('Удалить')}</button>
                        )}
                      </div>
                    </div>
                  ))}
                  {tplErr && !tplForm && <p role="alert" className="ks-muted">{tplErr}</p>}
                  {tplForm && (
                    <>
                      <h2 className="ks-list-head"><span>{tplForm.id ? tr('Изменить шаблон') : tr('Новый шаблон')}</span></h2>
                      <label className="field">{tr('Название шаблона')}
                        <input value={tplForm.name} maxLength={60} onChange={e => setTplForm({ ...tplForm, name: e.target.value })} />
                      </label>
                      <label className="field">{tr('Категория шаблона')}
                        <select value={tplForm.category} onChange={e => setTplForm({ ...tplForm, category: e.target.value })}>
                          {!tplForm.category && <option value="">{tr('Выберите категорию')}</option>}
                          {active.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                          {tplForm.category && !active.some(c => c.id === tplForm.category) && <option value={tplForm.category}>{(cats ?? []).find(c => c.id === tplForm.category)?.name ?? tr('Категория')}</option>}
                        </select>
                      </label>
                      {active.length === 0 && (
                        <>
                          <p className="ks-muted" role="note">{tr('Категорий пока нет, а шаблон и расход привязываются к категории. Создайте первую здесь (например, «Аренда»): она сразу выберется в шаблоне.')}</p>
                          <label className="field">{tr('Название новой категории')}
                            <input value={newCat} maxLength={60} onChange={e => setNewCat(e.target.value)} />
                          </label>
                          <button type="button" className="ks-btn secondary" disabled={busy || !newCat.trim()} onClick={() => saveCat(null, newCat, () => { setNewCat(''); setFormErr(null); })}>{tr('Создать категорию')}</button>
                          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
                        </>
                      )}
                      <label className="field">{tr('Сумма шаблона, ₾')}
                        <input inputMode="decimal" value={tplForm.amount} onChange={e => setTplForm({ ...tplForm, amount: e.target.value })} />
                      </label>
                      <label className="field">{tr('Филиал шаблона')}
                        <select value={tplForm.location} onChange={e => setTplForm({ ...tplForm, location: e.target.value })}>
                          <option value="">{tr('Не указан')}</option>
                          {locationOptions(tplForm.location, branchNames).map(l => <option key={l} value={l}>{l}</option>)}
                        </select>
                      </label>
                      <label className="field">{tr('Способ шаблона')}
                        <select value={tplForm.method} onChange={e => setTplForm({ ...tplForm, method: e.target.value })}>
                          <option value="">{tr('Не указан')}</option>
                          {METHODS.map(m => <option key={m} value={m}>{tr(m)}</option>)}
                        </select>
                      </label>
                      <label className="field">{tr('Комментарий шаблона')}
                        <input value={tplForm.comment} maxLength={500} onChange={e => setTplForm({ ...tplForm, comment: e.target.value })} />
                      </label>
                      {tplErr && <p role="alert" className="ks-muted">{tplErr}</p>}
                      <div className="ks-btns">
                        <button type="button" className="ks-btn" disabled={busy || !tplForm.name.trim() || !tplForm.category} onClick={saveTpl}>{busy ? tr('Сохраняю…') : tr('Сохранить шаблон')}</button>
                        <button type="button" className="ks-btn secondary" onClick={() => { setTplForm(null); setTplErr(null); }}>{tr('Закрыть')}</button>
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}

          {catPanel && (
            <>
              <h2 className="ks-list-head"><span>{tr('Категории')}</span></h2>
              <label className="field">{tr('Новая категория')}
                <input value={newCat} maxLength={60} onChange={e => setNewCat(e.target.value)} />
              </label>
              <button type="button" className="ks-btn secondary" disabled={busy || !newCat.trim()} onClick={() => saveCat(null, newCat, () => { setNewCat(''); setFormErr(null); })}>{tr('Добавить категорию')}</button>
              {formErr && !form && !voidId && <p role="alert" className="ks-muted">{formErr}</p>}
              {cats.map(c => (
                <div key={c.id}>
                  {rename?.id === c.id ? (
                    <>
                      <label className="field">{tr('Название категории')}
                        <input value={rename.name} maxLength={60} onChange={e => setRename({ id: c.id, name: e.target.value })} />
                      </label>
                      <div className="ks-btns">
                        <button type="button" className="ks-btn sm" disabled={busy || !rename.name.trim()} onClick={() => saveCat(c.id, rename.name, () => setRename(null))}>{tr('Сохранить название')}</button>
                        <button type="button" className="ks-btn secondary sm" onClick={() => setRename(null)}>{tr('Отмена')}</button>
                      </div>
                    </>
                  ) : (
                    <ListRow title={c.name} sub={[c.archived_at ? tr('В архиве · записей {expense_count}', { expense_count: c.expense_count }) : tr('Записей {expense_count}', { expense_count: c.expense_count })]}
                      end={
                        <span className="ks-btns">
                          <button type="button" className="ks-btn secondary sm" onClick={() => setRename({ id: c.id, name: c.name })}>{tr('Изменить')}</button>
                          <button type="button" className="ks-btn secondary sm" disabled={busy}
                            onClick={() => void call('owner_expense_category_archive', { p_id: c.id, p_archived: !c.archived_at }, () => setFormErr(null), setFormErr)}>{c.archived_at ? tr('Вернуть') : tr('В архив')}</button>
                        </span>
                      } />
                  )}
                </div>
              ))}
            </>
          )}

          {form && (
            <>
              <h2 className="ks-list-head"><span>{form.id ? tr('Изменить расход') : tr('Новый расход')}</span></h2>
              {active.length === 0 ? (
                <p className="ks-muted" role="note">{tr('Сначала создайте категорию (кнопка «Категории»).')}</p>
              ) : (
                <>
                  {!form.id && entryTpls.length > 0 && (
                    <label className="field">{tr('Шаблон')}
                      <select value={form.template} onChange={e => pickTemplate(e.target.value)}>
                        <option value="">{tr('Без шаблона')}</option>
                        {entryTpls.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </label>
                  )}
                  <label className="field">{tr('Сумма, ₾')}
                    <input inputMode="decimal" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} />
                  </label>
                  <label className="field">{tr('Дата')}
                    <input type="date" value={form.spent_on} onChange={e => setForm({ ...form, spent_on: e.target.value })} />
                  </label>
                  <label className="field">{tr('Категория')}
                    <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                      {active.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      {form.category && !active.some(c => c.id === form.category) && <option value={form.category}>{cats.find(c => c.id === form.category)?.name ?? tr('Категория')}</option>}
                    </select>
                  </label>
                  <label className="field">{tr('Филиал')}
                    <select value={form.location} onChange={e => setForm({ ...form, location: e.target.value })}>
                      <option value="">{tr('Не указан')}</option>
                      {locationOptions(form.location, branchNames).map(l => <option key={l} value={l}>{l}</option>)}
                    </select>
                  </label>
                  <label className="field">{tr('Способ оплаты')}
                    <select value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>
                      <option value="">{tr('Не указан')}</option>
                      {METHODS.map(m => <option key={m} value={m}>{tr(m)}</option>)}
                    </select>
                  </label>
                  <label className="field">{tr('Комментарий')}
                    <input value={form.comment} maxLength={500} onChange={e => setForm({ ...form, comment: e.target.value })} />
                  </label>
                  {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
                  <div className="ks-btns">
                    <button type="button" className="ks-btn" disabled={busy || !(num(form.amount) > 0) || !form.category} onClick={save}>{busy ? tr('Сохраняю…') : tr('Сохранить')}</button>
                    <button type="button" className="ks-btn secondary" onClick={() => { setForm(null); setFormErr(null); }}>{tr('Закрыть')}</button>
                  </div>
                </>
              )}
            </>
          )}

          {voidId && (
            <>
              <h2 className="ks-list-head"><span>{tr('Отмена расхода')}</span></h2>
              <label className="field">{tr('Причина отмены')}
                <input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} />
              </label>
              {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
              <div className="ks-btns">
                <button type="button" className="ks-btn danger" disabled={busy || !reason.trim()} onClick={doVoid}>{tr('Подтвердить отмену')}</button>
                <button type="button" className="ks-btn secondary" onClick={() => { setVoidId(null); setReason(''); setFormErr(null); }}>{tr('Не отменять')}</button>
              </div>
            </>
          )}

          <h2 className="ks-list-head"><span>{`${fmtDate(from)} — ${fmtDate(to)}`}</span><span>{gel(sum.total_sum)}</span></h2>
          {sum.count > 0 && (
            <>
              <div className="ks-tiles">
                <div className="ks-tile"><b>{tr('Расходы')}</b>{gel(sum.total_sum)}</div>
                <div className="ks-tile"><b>{tr('Записей')}</b>{sum.count}</div>
              </div>
              <h2 className="ks-list-head"><span>{tr('По категориям')}</span></h2>
              {sum.by_category.map(c => <ListRow key={c.category_id} title={c.name} sub={[tr('записей {count}', { count: c.count })]} end={<Pill tone="neutral">{gel(c.total_sum)}</Pill>} />)}
              <h2 className="ks-list-head"><span>{tr('По филиалам')}</span></h2>
              {sum.by_location.map(l => <ListRow key={l.location ?? 'none'} title={l.location ?? tr('Филиал не указан')} sub={[tr('записей {count}', { count: l.count })]} end={<Pill tone="neutral">{gel(l.total_sum)}</Pill>} />)}
              <h2 className="ks-list-head"><span>{tr('По способу оплаты')}</span></h2>
              {sum.by_method.map(m => <ListRow key={m.method} title={m.method ? tr(m.method) : tr('Способ не указан')} sub={[tr('записей {count}', { count: m.count })]} end={<Pill tone="neutral">{gel(m.total_sum)}</Pill>} />)}
            </>
          )}
          <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('Показаны оплаченные расходы. Валюта в данных не хранится: суммы в лари.')}</p>

          <h2 className="ks-list-head"><span>{tr('Операции')}</span><span>{list.total}</span></h2>
          <label className="field">{tr('Показывать категорию')}
            <select value={catFilter} onChange={e => setCatFilter(e.target.value)}>
              <option value="">{tr('Все категории')}</option>
              {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <button type="button" className="ks-btn secondary sm" onClick={() => setShowVoided(!showVoided)}>{showVoided ? tr('Скрыть отмененные') : tr('Показать отмененные')}</button>
          {list.items.length === 0 && <EmptyState icon="box" title={tr('Расходов за период нет')} />}
          {list.items.map(e => (
            <div key={e.id}>
              <ListRow title={e.category_name}
                sub={[[e.voided ? tr('Отменен') : null, fmtDate(e.spent_on), e.location, e.method && tr(e.method), e.comment].filter(Boolean).join(' · '), e.voided && e.void_reason ? tr('Причина: {void_reason}', { void_reason: e.void_reason }) : null].filter(Boolean) as string[]}
                end={<Pill tone="neutral">{gel(e.amount)}</Pill>} />
              {!e.voided && (
                <div className="ks-btns">
                  <button type="button" className="ks-btn secondary sm" aria-label={tr('Изменить расход {category_name} {x}', { category_name: e.category_name, x: fmtDate(e.spent_on) })} onClick={() => startEdit(e)}>{tr('Изменить')}</button>
                  <button type="button" className="ks-btn secondary sm" aria-label={tr('Отменить расход {category_name} {x}', { category_name: e.category_name, x: fmtDate(e.spent_on) })} onClick={() => { setForm(null); setFormErr(null); setReason(''); setVoidId(e.id); }}>{tr('Отменить расход')}</button>
                </div>
              )}
            </div>
          ))}
          {list.items.length < list.total && (
            <button type="button" className="ks-btn" disabled={more} onClick={() => void loadMore()}>{more ? tr('Загружаю…') : tr('Показать еще')}</button>
          )}
        </>
      )}
    </main>
  );
}
