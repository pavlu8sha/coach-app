import { useEffect, useRef, useState } from 'react';
import { locationOptions } from '../lib/branches';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { Loading } from './Message';
import { gel, monthIso, monthName } from './MonthPayments';
import { lastDay } from './OwnerIncome';
import { ownerRequestKey, clearOwnerRequestKey } from '../lib/ownerRequestKey';

// Экран владельца клуба (#269, шаг 1): журнал фактических расходов. Условия: docs/acceptance/owner-finance-269-expenses-2026-12-04.md.
// Данные и право доступа даёт сервер (owner_expense_*; 0250): клуб и пользователь в вызов не передаются.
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
const METHODS = ['Наличные', 'Перевод'];
const ERR: [string, string][] = [
  ['bad amount', 'Сумма должна быть больше нуля и не больше 10 000 000.'],
  ['bad date', 'Дата не может быть в будущем или старше пяти лет.'],
  ['bad category', 'Выберите категорию из списка (не архивную).'],
  ['bad method', 'Способ оплаты: наличные или перевод.'],
  ['bad comment', 'Комментарий не длиннее 500 символов.'],
  ['bad location', 'Филиал слишком длинный.'],
  ['bad name', 'Название категории: от 1 до 60 символов.'],
  ['duplicate', 'Такой шаблон или категория уже есть.'],
  ['bad template', 'Шаблон не найден или в архиве: обновите экран.'],
  ['template used', 'По шаблону уже вносились расходы: его можно только отправить в архив.'],
  ['reason required', 'Укажите причину отмены (до 300 символов).'],
  ['voided', 'Расход уже отменён.'],
  ['not found', 'Запись не найдена: обновите экран.'],
  ['ambiguous club', 'У владельца несколько клубов: раздел пока не поддерживает такой случай.'],
  ['bad period', 'Период указан неверно.'],
  ['request id reused', 'Данные изменились после неудачной попытки. Проверьте журнал и повторите.'],
  ['request id required', 'Нужна свежая версия приложения: закройте и откройте его заново.'],
  ['network', 'Нет связи. Попробуйте ещё раз.'],
];
const KEY_SCOPE = 'expense';
const expErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? 'Не получилось. Попробуйте ещё раз.';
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
      <h1>Расходы</h1>
      <label className="field">Месяц
        <select value={m1} onChange={e => setMonth(e.target.value)}>
          {[...new Set([...monthsBack(), m1])].sort().reverse().map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      </label>

      {denied && <p role="alert" className="ks-muted">Нет доступа к этому разделу.</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {!denied && !err && !(sum && list && cats) && <Loading />}

      {sum && list && cats && !denied && (
        <>
          <div className="ks-btns" style={{ marginTop: 8 }}>
            <button type="button" className="ks-btn" onClick={() => { setFormErr(null); setVoidId(null); setForm(blank(active[0]?.id ?? '')); }}>Добавить расход</button>
            <button type="button" className="ks-btn secondary" onClick={() => setCatPanel(v => !v)}>Категории</button>
            <button type="button" className="ks-btn secondary" onClick={() => setTplPanel(v => !v)}>Шаблоны</button>
          </div>

          {tplPanel && (
            <>
              <h2 className="ks-list-head"><span>Шаблоны</span></h2>
              {tplFailed && <p className="ks-muted" role="note">Шаблоны сейчас недоступны, журнал расходов работает как обычно.</p>}
              {!tplFailed && (
                <>
                  <button type="button" className="ks-btn secondary" onClick={() => { setTplErr(null); setTplForm(blankTpl(active[0]?.id ?? '')); }}>Новый шаблон</button>
                  {tpls.length === 0 && <p className="ks-muted" role="note">Шаблонов пока нет.</p>}
                  {tpls.map(t => (
                    <div key={t.id}>
                      <ListRow title={t.name}
                        sub={[[t.archived_at ? 'В архиве' : null, t.category_archived ? `${t.category_name} (категория в архиве)` : t.category_name, t.location, t.method].filter(Boolean).join(' · '), `Расходов по шаблону: ${t.used_count}`]}
                        end={t.amount == null ? undefined : <Pill tone="neutral">{gel(t.amount)}</Pill>} />
                      <div className="ks-btns">
                        <button type="button" className="ks-btn secondary sm" aria-label={`Изменить шаблон ${t.name}`} onClick={() => { setTplErr(null); setTplForm({ id: t.id, name: t.name, category: t.category_id, amount: t.amount == null ? '' : String(t.amount), location: t.location ?? '', method: t.method ?? '', comment: t.comment ?? '' }); }}>Изменить</button>
                        <button type="button" className="ks-btn secondary sm" disabled={busy} aria-label={`${t.archived_at ? 'Вернуть' : 'В архив'} шаблон ${t.name}`}
                          onClick={() => void call('owner_expense_template_archive', { p_id: t.id, p_archived: !t.archived_at }, () => setTplErr(null), setTplErr)}>{t.archived_at ? 'Вернуть' : 'В архив'}</button>
                        {t.used_count === 0 && (
                          <button type="button" className="ks-btn secondary sm" disabled={busy} aria-label={`Удалить шаблон ${t.name}`}
                            onClick={() => void call('owner_expense_template_delete', { p_id: t.id }, () => setTplErr(null), setTplErr)}>Удалить</button>
                        )}
                      </div>
                    </div>
                  ))}
                  {tplErr && !tplForm && <p role="alert" className="ks-muted">{tplErr}</p>}
                  {tplForm && (
                    <>
                      <h2 className="ks-list-head"><span>{tplForm.id ? 'Изменить шаблон' : 'Новый шаблон'}</span></h2>
                      <label className="field">Название шаблона
                        <input value={tplForm.name} maxLength={60} onChange={e => setTplForm({ ...tplForm, name: e.target.value })} />
                      </label>
                      <label className="field">Категория шаблона
                        <select value={tplForm.category} onChange={e => setTplForm({ ...tplForm, category: e.target.value })}>
                          {!tplForm.category && <option value="">Выберите категорию</option>}
                          {active.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                          {tplForm.category && !active.some(c => c.id === tplForm.category) && <option value={tplForm.category}>{(cats ?? []).find(c => c.id === tplForm.category)?.name ?? 'Категория'}</option>}
                        </select>
                      </label>
                      {active.length === 0 && (
                        <>
                          <p className="ks-muted" role="note">Категорий пока нет, а шаблон и расход привязываются к категории. Создайте первую здесь (например, «Аренда»): она сразу выберется в шаблоне.</p>
                          <label className="field">Название новой категории
                            <input value={newCat} maxLength={60} onChange={e => setNewCat(e.target.value)} />
                          </label>
                          <button type="button" className="ks-btn secondary" disabled={busy || !newCat.trim()} onClick={() => saveCat(null, newCat, () => { setNewCat(''); setFormErr(null); })}>Создать категорию</button>
                          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
                        </>
                      )}
                      <label className="field">Сумма шаблона, ₾
                        <input inputMode="decimal" value={tplForm.amount} onChange={e => setTplForm({ ...tplForm, amount: e.target.value })} />
                      </label>
                      <label className="field">Филиал шаблона
                        <select value={tplForm.location} onChange={e => setTplForm({ ...tplForm, location: e.target.value })}>
                          <option value="">Не указан</option>
                          {locationOptions(tplForm.location).map(l => <option key={l} value={l}>{l}</option>)}
                        </select>
                      </label>
                      <label className="field">Способ шаблона
                        <select value={tplForm.method} onChange={e => setTplForm({ ...tplForm, method: e.target.value })}>
                          <option value="">Не указан</option>
                          {METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                        </select>
                      </label>
                      <label className="field">Комментарий шаблона
                        <input value={tplForm.comment} maxLength={500} onChange={e => setTplForm({ ...tplForm, comment: e.target.value })} />
                      </label>
                      {tplErr && <p role="alert" className="ks-muted">{tplErr}</p>}
                      <div className="ks-btns">
                        <button type="button" className="ks-btn" disabled={busy || !tplForm.name.trim() || !tplForm.category} onClick={saveTpl}>{busy ? 'Сохраняю…' : 'Сохранить шаблон'}</button>
                        <button type="button" className="ks-btn secondary" onClick={() => { setTplForm(null); setTplErr(null); }}>Закрыть</button>
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}

          {catPanel && (
            <>
              <h2 className="ks-list-head"><span>Категории</span></h2>
              <label className="field">Новая категория
                <input value={newCat} maxLength={60} onChange={e => setNewCat(e.target.value)} />
              </label>
              <button type="button" className="ks-btn secondary" disabled={busy || !newCat.trim()} onClick={() => saveCat(null, newCat, () => { setNewCat(''); setFormErr(null); })}>Добавить категорию</button>
              {formErr && !form && !voidId && <p role="alert" className="ks-muted">{formErr}</p>}
              {cats.map(c => (
                <div key={c.id}>
                  {rename?.id === c.id ? (
                    <>
                      <label className="field">Название категории
                        <input value={rename.name} maxLength={60} onChange={e => setRename({ id: c.id, name: e.target.value })} />
                      </label>
                      <div className="ks-btns">
                        <button type="button" className="ks-btn sm" disabled={busy || !rename.name.trim()} onClick={() => saveCat(c.id, rename.name, () => setRename(null))}>Сохранить название</button>
                        <button type="button" className="ks-btn secondary sm" onClick={() => setRename(null)}>Отмена</button>
                      </div>
                    </>
                  ) : (
                    <ListRow title={c.name} sub={[c.archived_at ? `В архиве · записей ${c.expense_count}` : `Записей ${c.expense_count}`]}
                      end={
                        <span className="ks-btns">
                          <button type="button" className="ks-btn secondary sm" onClick={() => setRename({ id: c.id, name: c.name })}>Изменить</button>
                          <button type="button" className="ks-btn secondary sm" disabled={busy}
                            onClick={() => void call('owner_expense_category_archive', { p_id: c.id, p_archived: !c.archived_at }, () => setFormErr(null), setFormErr)}>{c.archived_at ? 'Вернуть' : 'В архив'}</button>
                        </span>
                      } />
                  )}
                </div>
              ))}
            </>
          )}

          {form && (
            <>
              <h2 className="ks-list-head"><span>{form.id ? 'Изменить расход' : 'Новый расход'}</span></h2>
              {active.length === 0 ? (
                <p className="ks-muted" role="note">Сначала создайте категорию (кнопка «Категории»).</p>
              ) : (
                <>
                  {!form.id && entryTpls.length > 0 && (
                    <label className="field">Шаблон
                      <select value={form.template} onChange={e => pickTemplate(e.target.value)}>
                        <option value="">Без шаблона</option>
                        {entryTpls.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </label>
                  )}
                  <label className="field">Сумма, ₾
                    <input inputMode="decimal" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} />
                  </label>
                  <label className="field">Дата
                    <input type="date" value={form.spent_on} onChange={e => setForm({ ...form, spent_on: e.target.value })} />
                  </label>
                  <label className="field">Категория
                    <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                      {active.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      {form.category && !active.some(c => c.id === form.category) && <option value={form.category}>{cats.find(c => c.id === form.category)?.name ?? 'Категория'}</option>}
                    </select>
                  </label>
                  <label className="field">Филиал
                    <select value={form.location} onChange={e => setForm({ ...form, location: e.target.value })}>
                      <option value="">Не указан</option>
                      {locationOptions(form.location).map(l => <option key={l} value={l}>{l}</option>)}
                    </select>
                  </label>
                  <label className="field">Способ оплаты
                    <select value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>
                      <option value="">Не указан</option>
                      {METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </label>
                  <label className="field">Комментарий
                    <input value={form.comment} maxLength={500} onChange={e => setForm({ ...form, comment: e.target.value })} />
                  </label>
                  {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
                  <div className="ks-btns">
                    <button type="button" className="ks-btn" disabled={busy || !(num(form.amount) > 0) || !form.category} onClick={save}>{busy ? 'Сохраняю…' : 'Сохранить'}</button>
                    <button type="button" className="ks-btn secondary" onClick={() => { setForm(null); setFormErr(null); }}>Закрыть</button>
                  </div>
                </>
              )}
            </>
          )}

          {voidId && (
            <>
              <h2 className="ks-list-head"><span>Отмена расхода</span></h2>
              <label className="field">Причина отмены
                <input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} />
              </label>
              {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
              <div className="ks-btns">
                <button type="button" className="ks-btn danger" disabled={busy || !reason.trim()} onClick={doVoid}>Подтвердить отмену</button>
                <button type="button" className="ks-btn secondary" onClick={() => { setVoidId(null); setReason(''); setFormErr(null); }}>Не отменять</button>
              </div>
            </>
          )}

          <h2 className="ks-list-head"><span>{`${fmtDate(from)} — ${fmtDate(to)}`}</span><span>{gel(sum.total_sum)}</span></h2>
          {sum.count > 0 && (
            <>
              <div className="ks-tiles">
                <div className="ks-tile"><b>Расходы</b>{gel(sum.total_sum)}</div>
                <div className="ks-tile"><b>Записей</b>{sum.count}</div>
              </div>
              <h2 className="ks-list-head"><span>По категориям</span></h2>
              {sum.by_category.map(c => <ListRow key={c.category_id} title={c.name} sub={[`записей ${c.count}`]} end={<Pill tone="neutral">{gel(c.total_sum)}</Pill>} />)}
              <h2 className="ks-list-head"><span>По филиалам</span></h2>
              {sum.by_location.map(l => <ListRow key={l.location ?? 'none'} title={l.location ?? 'Филиал не указан'} sub={[`записей ${l.count}`]} end={<Pill tone="neutral">{gel(l.total_sum)}</Pill>} />)}
              <h2 className="ks-list-head"><span>По способу оплаты</span></h2>
              {sum.by_method.map(m => <ListRow key={m.method} title={m.method} sub={[`записей ${m.count}`]} end={<Pill tone="neutral">{gel(m.total_sum)}</Pill>} />)}
            </>
          )}
          <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>Показаны оплаченные расходы. Валюта в данных не хранится: суммы в лари.</p>

          <h2 className="ks-list-head"><span>Операции</span><span>{list.total}</span></h2>
          <label className="field">Показывать категорию
            <select value={catFilter} onChange={e => setCatFilter(e.target.value)}>
              <option value="">Все категории</option>
              {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <button type="button" className="ks-btn secondary sm" onClick={() => setShowVoided(!showVoided)}>{showVoided ? 'Скрыть отменённые' : 'Показать отменённые'}</button>
          {list.items.length === 0 && <EmptyState icon="box" title="Расходов за период нет" />}
          {list.items.map(e => (
            <div key={e.id}>
              <ListRow title={e.category_name}
                sub={[[e.voided ? 'Отменён' : null, fmtDate(e.spent_on), e.location, e.method, e.comment].filter(Boolean).join(' · '), e.voided && e.void_reason ? `Причина: ${e.void_reason}` : null].filter(Boolean) as string[]}
                end={<Pill tone="neutral">{gel(e.amount)}</Pill>} />
              {!e.voided && (
                <div className="ks-btns">
                  <button type="button" className="ks-btn secondary sm" aria-label={`Изменить расход ${e.category_name} ${fmtDate(e.spent_on)}`} onClick={() => startEdit(e)}>Изменить</button>
                  <button type="button" className="ks-btn secondary sm" aria-label={`Отменить расход ${e.category_name} ${fmtDate(e.spent_on)}`} onClick={() => { setForm(null); setFormErr(null); setReason(''); setVoidId(e.id); }}>Отменить расход</button>
                </div>
              )}
            </div>
          ))}
          {list.items.length < list.total && (
            <button type="button" className="ks-btn" disabled={more} onClick={() => void loadMore()}>{more ? 'Загружаю…' : 'Показать ещё'}</button>
          )}
        </>
      )}
    </main>
  );
}
