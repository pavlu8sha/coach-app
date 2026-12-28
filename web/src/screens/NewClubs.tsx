import { useCallback, useEffect, useRef, useState } from 'react';
import { useDirtyGuard } from '../nav';
import { tr } from '../i18n';
import { clubDay } from '../lib/clubTime';
import { SHARED_BOT, botLink } from '../lib/clubProfile';
import { supabase } from '../lib/supabase';
import { genericKnown, userError } from '../lib/userError';
import { useConfirm } from '../ui/ConfirmSheet';
import { EmptyState, Pill } from '../ui/components';
import { Failure, Loading } from './Message';

// «Новые клубы» (0446): владелец приложения дает одноразовую ссылку, по ней тренер сам создает клуб в общем боте (вкладка «Приглашения», 0450).
// Условия: docs/CLUB_SELF_CREATE_ACCEPTANCE.md. Кто может приглашать, решает сервер.
export interface ClubInvite { id: string; note: string | null; created_at: string; expires_at: string; used_at: string | null; club: string | null; state: 'active' | 'used' | 'revoked' | 'expired' }

const errText = (e: unknown) => userError(e, m =>
  m.includes('too many invites') ? tr('Уже есть 20 действующих ссылок. Отзовите ненужные.')
  : m.includes('invite used') ? tr('По этой ссылке клуб уже создан. Обновите экран.')
  : genericKnown(m));
const call = async (fn: string, args?: Record<string, unknown>) => {
  try {
    return await supabase.rpc(fn, args);
  } catch (error) {
    return { data: null, error };
  }
};
const day = (at: string) => clubDay(at).split('-').reverse().join('.');

export default function NewClubs() {
  const { ask, dialog } = useConfirm();
  const [list, setList] = useState<ClubInvite[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Экран уже открывался: дальше сбой списка виден только на месте списка, форма и новая ссылка остаются (#1526).
  const [opened, setOpened] = useState(false);
  const run = useRef(0);
  const [note, setNote] = useState('');
  const [link, setLink] = useState<{ id: unknown; url: string; inCard?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDirtyGuard(note.trim() !== '');

  const load = useCallback(async () => {
    const n = ++run.current;
    const r = await call('club_invite_list');
    if (n !== run.current) return; // уже идет более свежее чтение
    if (r.error || !Array.isArray(r.data)) return setFailed(errText(r.error ?? 'bad answer'));
    setFailed(null);
    setList(r.data as ClubInvite[]);
    setOpened(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await call('club_invite_create', { p_note: note.trim() || null });
    setBusy(false);
    const { id, token } = (r.data ?? {}) as { id?: unknown; token?: unknown };
    if (r.error || typeof token !== 'string') return setError(errText(r.error ?? 'bad answer'));
    setLink({ id, url: botLink(SHARED_BOT, `new_${token}`) ?? '' });
    setCopied(false);
    setNote('');
    void load();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link?.url ?? '');
      setError(null);
      setCopied(true);
    } catch {
      setError(tr('Не получилось скопировать. Выделите ссылку и скопируйте вручную.'));
    }
  };
  const revoke = async (i: ClubInvite) => {
    if (!(await ask({ title: tr('Отозвать ссылку?'), lines: [[tr('Пометка'), i.note ?? tr('Без пометки')]], note: tr('По ней больше нельзя будет создать клуб.'), confirmLabel: tr('Отозвать'), danger: true }))) return;
    setBusy(true);
    setError(null);
    const r = await call('club_invite_revoke', { p_id: i.id });
    setBusy(false);
    if (r.error) setError(errText(r.error));
    else setLink(l => (l?.id === i.id ? null : l));
    void load();
  };

  // П6: прежнюю ссылку показать нельзя (в базе только отпечаток), поэтому сначала отзыв, затем новая с той же пометкой
  const replace = async (i: ClubInvite) => {
    if (!(await ask({ title: tr('Сделать новую ссылку?'), lines: [[tr('Пометка'), i.note ?? tr('Без пометки')]], note: tr('Прежняя ссылка перестанет работать. Отправьте человеку новую.'), confirmLabel: tr('Сделать новую') }))) return;
    setBusy(true);
    setError(null);
    const off = await call('club_invite_revoke', { p_id: i.id });
    if (off.error) {
      setError(errText(off.error));
    } else {
      const r = await call('club_invite_create', { p_note: i.note });
      const { id, token } = (r.data ?? {}) as { id?: unknown; token?: unknown };
      if (r.error || typeof token !== 'string') {
        setLink(l => (l?.id === i.id ? null : l));
        setNote(i.note ?? '');
        setError(`${tr('Прежняя ссылка отозвана, а новая не создалась.')} ${errText(r.error ?? 'bad answer')}`);
      } else {
        const url = botLink(SHARED_BOT, `new_${token}`) ?? '';
        // #1571: результат уже сделанной замены показывается сразу, не дожидаясь списка: пока новой строки в списке нет
        // (список читается, не прочитался или устарел), ссылка стоит под формой, потом переходит в свою карточку.
        const auto = await navigator.clipboard?.writeText(url).then(() => true, () => false) ?? false;
        setLink({ id, url, inCard: true });
        setCopied(auto);
        setBusy(false);
        void load();
        return;
      }
    }
    setBusy(false);
    void load();
  };

  const listFailure = failed && <Failure embedded={opened} title={tr('Не удалось загрузить ссылки')} text={failed} onRetry={() => { setFailed(null); setList(null); void load(); }} />;
  if (!opened) return listFailure || <Loading title={tr('Новые клубы')} card />;
  // #1571: в карточке ссылка только когда список виден; при сбое или повторном чтении списка она остается под формой.
  const linkCard = link?.inCard && !failed && list ? list.find(i => i.id === link.id)?.id : undefined;
  const linkBox = link && (
    <div role="status" style={{ marginTop: 12 }}>
      <p style={{ margin: '0 0 6px', overflowWrap: 'anywhere' }}>{link.url}</p>
      <p className="muted" style={{ margin: '0 0 8px' }}>{tr('Скопируйте сейчас: второй раз ссылка не показывается.')}</p>
      <button type="button" className="ks-btn secondary" onClick={() => void copy()}>{copied ? tr('Скопировано') : tr('Скопировать')}</button>
    </div>
  );
  return (
    <main className="page">
      <h1>{tr('Новые клубы')}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>{tr('Отправьте ссылку будущему владельцу. Он откроет ее в Telegram, назовет клуб и настроит его сам. Ссылка создает один клуб и действует 14 дней.')}</p>
      <form className="ks-card" onSubmit={e => { e.preventDefault(); void create(); }}>
        <label className="field">{tr('Для кого ссылка')}
          <input type="text" value={note} maxLength={60} disabled={busy} placeholder={tr('Например: Иван, Ереван')} onChange={e => setNote(e.target.value)} />
        </label>
        <button type="submit" className="ks-btn" style={{ marginTop: 10 }} disabled={busy}>{tr('Создать ссылку')}</button>
        {!linkCard && linkBox}
        {error && <p className="error" role="alert">{error}</p>}
      </form>
      <div style={{ height: 12 }} />
      {listFailure || (!list ? <Loading rows={3} card /> : <>
        {list.length === 0 && <EmptyState icon="users" title={tr('Ссылок пока нет')} text={tr('Здесь будет видно, кто уже создал клуб.')} />}
        {list.map(i => (
          <article className="ks-card" key={i.id}>
            <div className="ks-line pin-end">
              <b style={{ overflowWrap: 'anywhere' }}>{i.note ?? tr('Без пометки')}</b>
              <Pill tone={i.state === 'used' ? 'primary' : undefined}>{i.state === 'used' ? tr('Клуб создан') : i.state === 'active' ? tr('Ждет') : i.state === 'revoked' ? tr('Отозвана') : tr('Срок вышел')}</Pill>
            </div>
            <div className="ks-muted">{i.state === 'used' ? [i.club, day(i.used_at ?? i.created_at)].filter(Boolean).join(' · ') : i.state === 'active' ? tr('Действует до {d}', { d: day(i.expires_at) }) : tr('Создана {d}', { d: day(i.created_at) })}</div>
            {i.id === linkCard && linkBox}
            {i.state === 'active' && (
              <div className="ks-line" style={{ marginTop: 10, justifyContent: 'flex-start' }}>
                <button type="button" className="ks-btn secondary sm" disabled={busy} aria-label={tr('Новая ссылка: {x}', { x: i.note ?? day(i.created_at) })} onClick={() => void replace(i)}>{tr('Новая ссылка')}</button>
                <button type="button" className="ks-btn secondary sm" disabled={busy} aria-label={tr('Отозвать ссылку: {x}', { x: i.note ?? day(i.created_at) })} onClick={() => void revoke(i)}>{tr('Отозвать')}</button>
              </div>
            )}
          </article>
        ))}
      </>)}
      {dialog}
    </main>
  );
}
