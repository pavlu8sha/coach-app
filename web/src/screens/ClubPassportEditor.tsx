import { useEffect, useState } from 'react';
import { useDirtyGuard } from '../nav';
import { inviteLink, reloadClubProfile, safeBot, safeInviteCode, useClubProfile, type ClubBranch, type ClubProfile } from '../lib/clubProfile';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';

// Редактор паспорта клуба (#1236 этап 1б, Б5–Б8): название, короткое название, ссылки и филиалы.
// Пишет только club_profile_save (0359/0360): права и форму данных проверяет сервер, здесь та же проверка до отправки.
const MAX_BRANCHES = 20;
interface Form { title: string; shortTitle: string; channel: string; admin: string; installment: string; bot: string; invite: string; branches: { name: string; map: string }[] }

const toForm = (p: ClubProfile | null): Form => ({
  title: p?.title ?? '',
  shortTitle: p?.shortTitle ?? '',
  channel: p?.channelUrl ?? '',
  admin: p?.adminChatUrl ?? '',
  installment: p?.installmentChatUrl ?? '',
  bot: p?.botUsername ?? '',
  invite: p?.inviteCode ?? '',
  branches: (p?.branches ?? []).map(b => ({ name: b.name, map: b.map ?? '' })),
});
const sig = (f: Form) => JSON.stringify(f);
const urlOk = (v: string) => v.trim() === '' || /^https:\/\/\S+$/.test(v.trim());
const orNull = (v: string) => (v.trim() === '' ? null : v.trim());
const botOrNull = (v: string) => orNull(v.trim().replace(/^@/, ''));
const inviteOrNull = (v: string) => orNull(v.trim().toLowerCase());

function validate(f: Form): string | null {
  if (!f.title.trim()) return tr('Укажите название клуба.');
  if (f.title.trim().length > 80) return tr('Название не длиннее 80 символов.');
  if (f.shortTitle.trim().length > 40) return tr('Короткое название не длиннее 40 символов.');
  if (![f.channel, f.admin, f.installment, ...f.branches.map(b => b.map)].every(urlOk)) return tr('Ссылка должна начинаться с https://');
  if ([f.channel, f.admin, f.installment, ...f.branches.map(b => b.map)].some(v => v.trim().length > 300)) return tr('Ссылка не длиннее 300 символов.');
  if (botOrNull(f.bot) !== null && !safeBot(f.bot)) return tr('Имя бота: латиница, цифры и «_», от 4 до 32 знаков, без ссылки.');
  if (inviteOrNull(f.invite) !== null && !safeInviteCode(f.invite)) return tr('Код приглашения: латинские буквы, цифры и «-», от 3 до 40 знаков.');
  if (f.branches.length > MAX_BRANCHES) return tr('Не больше 20 филиалов.');
  if (f.branches.some(b => !b.name.trim())) return tr('У филиала нужно название.');
  if (f.branches.some(b => b.name.trim().length > 60)) return tr('Название филиала не длиннее 60 символов.');
  return null;
}

export default function ClubPassportEditor({ clubId }: { clubId: string }) {
  const state = useClubProfile();
  const profile = state.status === 'ready' ? state.profile : null;
  const known = state.status === 'ready' || state.status === 'empty';
  const [base, setBase] = useState<Form | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Форма заполняется, когда паспорт известен; после сохранения берет перечитанный паспорт как новую основу.
  useEffect(() => {
    if (!known) return;
    const next = toForm(profile);
    setBase(next);
    setForm(f => (f === null || (base && sig(f) === sig(base)) ? next : f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known, profile]);
  useDirtyGuard(!!form && !!base && sig(form) !== sig(base));

  if (state.status === 'error') return (
    <section className="ks-card">
      <p role="alert" className="error">{tr('Не удалось загрузить паспорт клуба.')} <button type="button" className="link-btn" onClick={state.retry}>{tr('Повторить')}</button></p>
    </section>
  );
  if (!form) return <section className="ks-card ks-skel" aria-busy="true" style={{ minHeight: 120 }} />;

  const link = base ? inviteLink(base.bot, base.invite) : null; // только сохраненные бот и код: ссылка уже работает
  const set = (patch: Partial<Form>) => { setForm({ ...form, ...patch }); setMsg(null); };
  const setBranch = (i: number, patch: Partial<Form['branches'][number]>) =>
    set({ branches: form.branches.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const move = (i: number, d: -1 | 1) => {
    const b = [...form.branches];
    [b[i], b[i + d]] = [b[i + d], b[i]];
    set({ branches: b });
  };
  const label = (i: number) => form.branches[i].name.trim() || tr('Филиал {n}', { n: i + 1 });

  const submit = async () => {
    if (busy) return;
    const bad = validate(form);
    if (bad) return setMsg({ ok: false, text: bad });
    setBusy(true);
    setMsg(null);
    const branches: ClubBranch[] = form.branches.map(b => ({ name: b.name.trim(), map: orNull(b.map) }));
    const p = {
      title: form.title.trim(), short_title: orNull(form.shortTitle), logo_url: profile?.logoUrl ?? null,
      channel_url: orNull(form.channel), admin_chat_url: orNull(form.admin), installment_chat_url: orNull(form.installment), bot_username: botOrNull(form.bot), invite_code: inviteOrNull(form.invite), branches,
    };
    let error: { code?: string } | null = null;
    try {
      ({ error } = await supabase.rpc('club_profile_save', { expected_club: clubId, p }));
    } catch {
      error = { code: 'network' };
    }
    if (error) {
      setBusy(false);
      const botLocked = error.code === '42501' && botOrNull(form.bot) !== botOrNull(base?.bot ?? ''); // 0387: клубов несколько, бот из приложения не меняется
      return setMsg({ ok: false, text: error.code === '22023' ? tr('Сервер не принял данные: проверьте поля.')
        : error.code === '23505' ? tr('Этот код приглашения уже занят другим клубом.')
        : botLocked ? tr('Бот клуба меняет только владелец приложения. Верните прежнее имя бота и сохраните остальное.')
        : error.code === '42501' ? tr('Нет прав менять паспорт этого клуба.') : tr('Не удалось сохранить. Проверьте связь и повторите.') });
    }
    const saved = toForm({ clubId, title: p.title, shortTitle: p.short_title, logoUrl: p.logo_url, channelUrl: p.channel_url, adminChatUrl: p.admin_chat_url, installmentChatUrl: p.installment_chat_url, botUsername: p.bot_username, inviteCode: p.invite_code, branches });
    setBase(saved);
    setForm(saved);
    setBusy(false);
    setMsg({ ok: true, text: tr('Сохранено.') });
    void reloadClubProfile();
  };

  const field = (name: string, key: 'title' | 'shortTitle' | 'channel' | 'admin' | 'installment' | 'bot' | 'invite', hint?: string, url = false) => (
    <>
      <label className="field">{name}
        <input type="text" inputMode={url ? 'url' : undefined} value={form[key]} placeholder={url ? 'https://t.me/…' : undefined}
          aria-describedby={hint ? `cp-${key}-hint` : undefined}
          maxLength={url ? 300 : key === 'shortTitle' ? 40 : key === 'bot' ? 33 : key === 'invite' ? 40 : 80} onChange={e => set({ [key]: e.target.value } as Partial<Form>)} />
      </label>
      {hint && <small id={`cp-${key}-hint`} className="muted">{hint}</small>}
    </>
  );

  return (
    <section className="ks-card" aria-labelledby="club-passport-title">
      <h2 id="club-passport-title" className="ks-section-title">{tr('Паспорт клуба')}</h2>
      <p className="muted" style={{ marginTop: 0 }}>{tr('Название, контакты и филиалы на экранах «О клубе», в заявке на пробную и в правилах оплаты. Пустое поле — на экранах этого нет.')}</p>
      {field(tr('Название'), 'title', tr('Например: FC KickStart Tbilisi'))}
      {field(tr('Короткое название'), 'shortTitle', tr('Для приветствия «Добро пожаловать в …». Пусто — полное название.'))}
      {field(tr('Канал клуба'), 'channel', undefined, true)}
      {field(tr('Чат администратора'), 'admin', undefined, true)}
      {field(tr('Контакт по рассрочке'), 'installment', undefined, true)}
      {field(tr('Бот Telegram'), 'bot', tr('Имя бота клуба без @: ссылки на приглашение и на сбор ведут в него. Пусто — ссылок нет.'))}
      {field(tr('Код приглашения'), 'invite', tr('Для клубов общего бота: по ссылке с этим кодом новый человек попадает в ваш клуб.'))}
      {link && !base?.admin && <p className="note" role="status" style={{ marginBottom: 0 }}>{tr('Укажите «Чат администратора» до того, как звать родителей: без него в политике для родителей не будет контакта клуба.')}</p>}
      {link && (
        <div style={{ margin: '6px 0' }}>
          <p className="muted" style={{ margin: '0 0 6px', overflowWrap: 'anywhere' }}>{link}</p>
          <button type="button" className="ks-btn secondary sm" aria-label={tr('Скопировать ссылку-приглашение')}
            onClick={() => void navigator.clipboard?.writeText(link).then(() => setCopied(true))}>{copied ? tr('Скопировано') : tr('Скопировать')}</button>
        </div>
      )}
      <h3 className="ks-section-title">{tr('Филиалы')}</h3>
      {form.branches.map((b, i) => (
        <div key={i} className="ks-card" style={{ marginBottom: 8 }}>
          <label className="field">{tr('Название филиала')}
            <input type="text" aria-label={tr('Филиал {n}: название', { n: i + 1 })} maxLength={60}
              value={b.name} onChange={e => setBranch(i, { name: e.target.value })} />
          </label>
          <label className="field">{tr('Ссылка на карту (https://…)')}
            <input type="text" inputMode="url" aria-label={tr('Филиал {n}: ссылка на карту', { n: i + 1 })} maxLength={300}
              value={b.map} onChange={e => setBranch(i, { map: e.target.value })} />
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" className="ks-btn secondary sm" style={{ flex: 1 }} disabled={i === 0} aria-label={tr('{b}: выше', { b: label(i) })} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="ks-btn secondary sm" style={{ flex: 1 }} disabled={i === form.branches.length - 1} aria-label={tr('{b}: ниже', { b: label(i) })} onClick={() => move(i, 1)}>↓</button>
            <button type="button" className="ks-btn secondary sm" style={{ flex: 2 }} aria-label={tr('{b}: удалить', { b: label(i) })} onClick={() => set({ branches: form.branches.filter((_, j) => j !== i) })}>{tr('Удалить')}</button>
          </div>
        </div>
      ))}
      <button type="button" className="ks-btn secondary" disabled={form.branches.length >= MAX_BRANCHES}
        onClick={() => set({ branches: [...form.branches, { name: '', map: '' }] })}>{tr('Добавить филиал')}</button>
      <button type="button" className="ks-btn" style={{ marginTop: 10 }} disabled={busy} onClick={() => void submit()}>{tr('Сохранить паспорт')}</button>
      {msg && <p className={msg.ok ? 'muted' : 'error'} role={msg.ok ? 'status' : 'alert'} style={{ margin: '8px 0 0' }}>{msg.text}</p>}
      <p className="muted" style={{ marginBottom: 0 }}>{tr('Эмблема клуба меняется в разделе «Фото клуба».')}</p>
    </section>
  );
}
