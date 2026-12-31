import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNav, useSubEntry } from '../nav';
import { loadMyChildren } from '../lib/myChildren';
import { supabase } from '../lib/supabase';
import { currentUserId } from '../lib/auth';
import { EmptyState, ListRow } from '../ui/components';
import { BackNav } from '../ui/nav';
import Link, { HideWhen, useLinkPolicyOpen } from './Link';
import LinkStatus from './LinkStatus';
import PlayerProfile from './PlayerProfile';
import FamilyPlayerAvatar from '../ui/FamilyPlayerAvatar';
import { Failure, Loading } from './Message';
import { useConfirm } from '../ui/ConfirmSheet';
import { errMsg } from '../lib/coach';
import { tr } from '../i18n';

interface Kid { id: string; name: string; group: string | null; former?: boolean }
// Статус привязки аккаунта ребенка (#735): пока он неизвестен или не удалось проверить, действий над кодом нет
type LinkState = 'loading' | 'linked' | 'free' | 'error';
// Статус действует только для того поколения списка (счетчик reload), в котором получен: с началом новой загрузки
// списка он недействителен в том же рендере (состояние «loading»), без промежутка до эффекта.
interface LinkEntry { gen: number; s: LinkState }

// Память между открытиями экрана: список детей и последний известный статус привязки показываются сразу,
// свежие данные подтягиваются тихо (иначе при каждом открытии заглушка и смена текста). Сбрасывается при выходе/смене пользователя.
let kidsMemory: { kids: Kid[]; links: Record<string, LinkState> } | null = null;
let memoryUser: string | undefined;
export function resetMyKidsCache() { kidsMemory = null; memoryUser = undefined; }
export function myKidsAuthEvent(ev: string, session: { user?: { id?: string } } | null) {
  const id = session?.user?.id;
  if (ev === 'SIGNED_OUT' || (id && memoryUser && id !== memoryUser)) kidsMemory = null;
  if (id) memoryUser = id;
}

// «Мои дети»: привязанные дети текущего пользователя, добавление ребенка и статус запросов.
export default function MyKids({ onBack }: { onBack: () => void }) {
  const { ask, dialog: confirmDialog } = useConfirm();
  const [kids, setKids] = useState<Kid[] | null>(() => kidsMemory?.kids ?? null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const refreshKids = useCallback(() => setReload(n => n + 1), []);
  const nav = useNav();
  const policyOpen = useLinkPolicyOpen();
  const playerEntry = useSubEntry('mk.player');
  const [confirmedGen, setConfirmedGen] = useState<number | null>(null);
  const rows = useRef(new Map<string, HTMLDivElement>());
  const returnToId = useRef<string | null>(null);
  // Восстанавливаем фокус вместе с первым коммитом возвращенного списка, до отрисовки.
  useLayoutEffect(() => {
    if (playerEntry || !returnToId.current) return;
    const trigger = rows.current.get(returnToId.current)?.querySelector<HTMLButtonElement>('button.ks-row');
    if (trigger) {
      trigger.focus({ preventScroll: true });
      returnToId.current = null;
    }
  }, [playerEntry, kids, confirmedGen]);
  const statusOpen = Boolean(useSubEntry('mk.status')); // статусы запросов — запись стека
  const wasStatus = useRef(false);
  useEffect(() => {
    if (wasStatus.current && !statusOpen) setReload(n => n + 1);
    wasStatus.current = statusOpen;
  }, [statusOpen]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({}); // выданные в этой сессии коды для ребенка
  const [linkStates, setLinkStates] = useState<Record<string, LinkEntry>>(() => Object.fromEntries(Object.entries(kidsMemory?.links ?? {}).map(([id, st]) => [id, { gen: 0, s: st }])));
  const linkStateOf = (id: string): LinkState => { const e = linkStates[id]; return e && e.gen === reload ? e.s : 'loading'; };
  const linkStateRef = useRef(linkStateOf); // актуальный статус для обработчиков (защита от нажатия по устаревшему экрану)
  linkStateRef.current = linkStateOf;
  const kidsGen = useRef(0); // поколение списка, из которого получен текущий список детей
  const seq = useRef<Record<string, number>>({}); // номер последней проверки ребенка: ответ более ранней не применяется
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true; // при повторном запуске эффекта (StrictMode) снова «жив»
    return () => { alive.current = false; };
  }, []);
  const seqNext = useRef(0); // общий счетчик проверок (номера не повторяются)

  useEffect(() => {
    let cancelled = false; // устаревший ответ прежней загрузки списка не применяется
    const gen = reload;
    void (async () => {
      const who = await currentUserId();
      if (cancelled) return;
      if (who.error !== undefined) return setError(who.error);
      const me = who.id;
      const links = await loadMyChildren();
      if (cancelled) return;
      if (links.error) return setError(errMsg(links.error));
      kidsGen.current = gen;
      const list = (links.kids ?? []).map(k => ({ id: k.player_id, name: k.full_name ?? '', group: k.group_name, former: k.status === 'inactive' }));
      kidsMemory = { kids: list, links: Object.fromEntries(list.filter(k => kidsMemory?.links[k.id]).map(k => [k.id, kidsMemory!.links[k.id]])) };
      setConfirmedGen(gen);
      setKids(list); // новый массив: статусы привязки перепроверяются для этого поколения списка
    })();
    return () => { cancelled = true; };
  }, [reload]);

  const checkLinked = useCallback(async (id: string, gen: number) => {
    const n = (seq.current[id] = ++seqNext.current);
    setLinkStates(m => (m[id]?.gen === gen && m[id].s !== 'loading' ? m : { ...m, [id]: { gen, s: 'loading' } })); // известный статус не затираем «Проверяю…»: тихая перепроверка
    let next: LinkState;
    try {
      const r = await supabase.rpc('child_linked', { p: id });
      // ошибка и ответ не true/false не считаются «не привязан»
      next = r.error ? 'error' : r.data === true ? 'linked' : r.data === false ? 'free' : 'error';
    } catch {
      next = 'error'; // отклоненный запрос (сеть и т.п.): тот же безопасный error, текст исключения не показываем
    }
    if (!alive.current || seq.current[id] !== n) return;
    if (kidsMemory) kidsMemory.links[id] = next;
    setLinkStates(m => ({ ...m, [id]: { gen, s: next } }));
  }, []);

  useEffect(() => {
    if (!kids) return;
    kids.forEach(k => void checkLinked(k.id, kidsGen.current));
  }, [kids, checkLinked]);

  const makeCode = async (id: string) => {
    if (linkStateRef.current(id) !== 'free') return;
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('create_child_code', { p: id });
    setBusy(false);
    if (r.error) return setMsg(r.error.message.includes('Could not find the function') ? tr('Это действие пока недоступно.') : errMsg(r.error));
    setCodes(c => ({ ...c, [id]: r.data as string }));
  };

  const unlinkChild = async (id: string) => {
    if (linkStateRef.current(id) !== 'linked') return;
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('unlink_child', { p: id });
    setBusy(false);
    if (r.error) return setMsg(errMsg(r.error));
    setCodes(c => { const n = { ...c }; delete n[id]; return n; });
    setReload(n => n + 1);
  };

  const askRevoke = async (k: Kid) => {
    if (!(await ask({ title: tr('Отозвать согласие?'), lines: [[tr('Ребенок'), k.name]], note: tr('Ребенок и все его данные пропадут из вашего приложения. Чтобы вернуть ребенка, нужен новый код.'), confirmLabel: tr('Отозвать согласие'), danger: true }))) return;
    await revoke(k.id);
  };
  const revoke = async (id: string) => {
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('revoke_consent', { p: id });
    setBusy(false);
    if (r.error) setMsg(r.error.message.includes('Could not find the function') ? tr('Это действие пока недоступно.') : errMsg(r.error));
    setReload(n => n + 1);
  };

  if (statusOpen) return <LinkStatus onBack={() => nav.back()} />;
  if (error) return <Failure title={tr('Не удалось загрузить детей')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={<BackNav onBack={onBack} managed />} />;
  if (!kids || (playerEntry && confirmedGen !== reload)) return <Loading />;
  if (playerEntry) {
    const selected = kids.find(k => k.id === playerEntry.params?.pid);
    if (!selected) return <main className="page"><BackNav onBack={() => nav.back()} managed /><h1>{tr('Профиль недоступен')}</h1></main>;
    return <PlayerProfile key={selected.id} playerId={selected.id} onBack={() => nav.back()} />;
  }

  return (
    <main className="page">
      <HideWhen hide={policyOpen}>
        <BackNav onBack={onBack} managed />
        <h1>{tr('Мои дети')}</h1>
        {kids.length === 0 ? (
          <EmptyState icon="users" title={tr('Нет привязанных детей')} text={tr('Найдите ребенка ниже. Администратор клуба подтвердит запрос.')} />
        ) : (
          kids.map(k => (
            <div key={k.id} ref={el => { if (el) rows.current.set(k.id, el); else rows.current.delete(k.id); }}>
              <ListRow avatar={k.name} avatarContent={confirmedGen === reload && !policyOpen
                ? <FamilyPlayerAvatar key={`${k.id}:${reload}`} playerId={k.id} name={k.name} lazy /> : undefined} title={k.name} sub={k.former ? [tr('Бывший игрок')] : k.group ? [k.group] : undefined}
                onClick={confirmedGen === reload ? () => { returnToId.current = k.id; nav.push('mk.player', { pid: k.id }); } : undefined} />
              {codes[k.id] ? (
                <div className="ks-card" style={{ marginTop: -4, marginBottom: 8 }}>
                  <p className="muted">{tr('Код для ребенка (действует 3 дня): ребенок выбирает роль «Ребенок» и вводит его при входе.')}</p>
                  <p style={{ fontSize: 24, letterSpacing: 4, fontWeight: 600 }}>{codes[k.id]}</p>
                </div>
              ) : linkStateOf(k.id) === 'loading' ? (
                <div className="ks-link-row" style={{ display: 'flex', marginBottom: 8 }}><div className="ks-back" role="status" style={{ color: 'var(--ks-text-muted)', fontWeight: 400, cursor: 'default' }}>{tr('Проверяю привязку аккаунта…')}</div></div> /* своя строка на всю ширину, как у кнопок «Код для ребенка» / «Отвязать»: страница не прыгает, когда проверка закончилась */
              ) : linkStateOf(k.id) === 'error' ? (
                <div style={{ marginBottom: 8 }}>
                  <p className="error" role="alert">{tr('Не удалось проверить привязку аккаунта ребенка. Действия с кодом скрыты, пока проверка не пройдет.')}</p>
                  <button type="button" className="ks-back" onClick={() => void checkLinked(k.id, reload)}>{tr('Повторить проверку')}</button>
                </div>
              ) : linkStateOf(k.id) === 'linked' ? (
                <div className="ks-link-row" style={{ display: 'flex', marginBottom: 8 }}><button type="button" className="ks-back" disabled={busy} onClick={() => void unlinkChild(k.id)}>{tr('Отвязать аккаунт ребенка')}</button></div>
              ) : (
                <div className="ks-link-row" style={{ display: 'flex', marginBottom: 8 }}><button type="button" className="ks-back" disabled={busy} onClick={() => void makeCode(k.id)}>{tr('Код для ребенка')}</button></div>
              )}
              <button type="button" className="ks-back" style={{ marginBottom: 8 }} disabled={busy} onClick={() => void askRevoke(k)}>{tr('Отозвать согласие')}</button>
            </div>
          ))
        )}
        {msg && <p className="error">{msg}</p>}
      </HideWhen>
      <div style={{ height: 8 }} />
      <Link onApproved={refreshKids} onOpenStatus={() => nav.push('mk.status')} />
      {confirmDialog}
    </main>
  );
}
