import { cleanDrafts, DraftOwner, draftsEnabled } from './lib/attendanceDraft';
import ClubEntry from './ui/ClubEntry';
import { sharedBotAddress } from './lib/sharedBotAddress';
import { settingsClub } from './lib/settingWrite';
import CoachMarks from './screens/CoachMarks';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { supabase } from './lib/supabase';
import { loadMyChildren } from './lib/myChildren';
import { createShellActor, type ShellActor, type ShellSession } from './lib/shellActor';
import { CashMutationScope } from './lib/cashMutationScope';
import { OwnerAccessContext, type OwnerAccessScope } from './lib/ownerAccess';
import { DiaryActorScope } from './lib/diaryAuthorization';
import { saveMyRole } from './lib/role';
import CreateClub from './screens/CreateClub';
import AppOwner from './screens/AppOwner';
import { showAppOwnerAdmin } from './lib/appOwner';
import { AuthError, hasSession, signInWithTelegram, signInWithWidget } from './lib/auth';
import { syncTelegramUsername } from './lib/tgUsername';
import { configured } from './lib/supabase';
import { closeApp, initData, inTelegram, prepareTelegram } from './lib/telegram';
import { createExtraRosterWork, ExtraRosterContext } from './screens/Extra';
import AdminSection from './screens/AdminSection';
import { DEFAULT_BAR, MENU_KEY, adminBarItems, isSection, parseBar, type SectionId } from './lib/adminMenu';
import Home from './screens/Home';
import { pointsAuthEvent } from './screens/PointsLedger';
import { myKidsAuthEvent } from './screens/MyKids';
import { progressAuthEvent } from './screens/PlayerProgress';
import { testingAuthEvent } from './lib/testing';
import { parentEquipmentAuthEvent } from './screens/ParentEquipment';
import { attentionAuthEvent } from './screens/Attention';
import { onCurrency, currency } from './lib/currency';
import { clubZone, onClubZone } from './lib/clubTime';
import { clubCurrencyAuthEvent, loadClubCurrency } from './lib/clubCurrency';
import { clubDebtStartReset, loadClubDebtStart, onClubDebtStartLost } from './lib/clubDebtStart';
import { clubColorAuthEvent, restoreClubColor, restoreTelegramColor } from './lib/clubColor';
import { ownerRequestKeysAuthEvent } from './lib/ownerRequestKey';
import { clubProfileAuthEvent } from './lib/clubProfile';
import { diaryLinksAuthEvent } from './lib/diaryLinksMemory';
import { photosAuthEvent } from './lib/photos';
import Payments from './screens/Payments';
import Players from './screens/Players';
import Schedule from './screens/Schedule';
import Matches from './screens/Matches';
import FamilyCompetitionMatches from './screens/FamilyCompetitionMatches';
import LocationCash from './screens/LocationCash';
import Profile from './screens/Profile';
import { CampDiary, OwnerDiaryEntry, OwnerDiaryWorkspace } from './screens/CampDiary';
import Message, { Failure, Splash } from './screens/Message';
import BrowserLogin, { browserLoginEnabled } from './screens/BrowserLogin';
import About from './screens/About';
import Welcome from './screens/Welcome';
import ParentSchedule from './screens/ParentSchedule';
import ChildSchedule from './screens/ChildSchedule';
import RoleSelect, { type Role } from './screens/RoleSelect';
import More from './screens/More';
import CoachMatches from './screens/CoachMatches';
import Group from './screens/Group';
import Sessions from './screens/Sessions';
import ChildHome, { ChildCode, type ChildPlayer } from './screens/ChildHome';
import ChildMatches from './screens/ChildMatches';
import ChildProfile from './screens/ChildProfile';
import { errMsg, type CoachGroup } from './lib/coach';
import { GroupOrderContext, useGroupOrderSource } from './lib/groupOrder';
import { MobileTabs } from './ui/MobileTabs';
import { COACH_BAR } from './lib/coachMenu';
import Stats from './screens/Stats';
import CoachMore from './screens/CoachMore';
import { DirtyGuardHost, NavProvider, clearNavStorage, useActiveRoot, useNavScope, useNavStore } from './nav';
import { equipmentWanted, forgetEquipment, rememberEquipment } from './lib/equipmentLink';
import { openedByNewClubLink, peekCampSlug, peekOpenTarget, takeCampSlug, takeOpenTarget } from './lib/startParam';
import { tr } from './i18n';

const MODE_KEY = 'ks.parentMode';
function readParentMode(): boolean {
  try {
    return localStorage.getItem(MODE_KEY) === '1';
  } catch {
    return false;
  }
}
function writeParentMode(on: boolean) {
  try {
    localStorage.setItem(MODE_KEY, on ? '1' : '0');
  } catch {
    /* хранилище недоступно — режим просто не запомнится */
  }
}

type State = { kind: 'loading' } | { kind: 'ready' } | { kind: 'outside' } | { kind: 'config' } | { kind: 'create-club'; move: boolean } | { kind: 'error'; text: string; title?: string; code?: string };

type Tab = 'about' | 'home' | 'schedule' | 'matches' | 'payments' | 'profile' | 'more' | 'group' | 'attendance' | 'cash' | SectionId;

const PREVIEW_LABEL: Record<Role, string> = { parent: 'Родитель', child: 'Ребенок', guest: 'Гость', coach: 'Тренер без групп' };
const PROFILE_ERR_AUTH = tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.');
const PROFILE_ERR_MISSING = tr('Профиль не найден. Попробуйте войти еще раз.');

// Запомненные между экранами данные пользователя: сбрасываются при выходе, смене аккаунта и смене клуба.
function resetUserCaches(ev: string, session: ShellSession) {
  pointsAuthEvent(ev, session);
  clubProfileAuthEvent(ev, session);
  photosAuthEvent(ev, session);
  myKidsAuthEvent(ev, session);
  progressAuthEvent(ev, session);
  testingAuthEvent(ev, session);
  parentEquipmentAuthEvent(ev, session);
  attentionAuthEvent(ev, session);
  ownerRequestKeysAuthEvent(ev, session);
  clubColorAuthEvent(ev, session);
  clubCurrencyAuthEvent(ev, session);
  if (ev === 'SIGNED_OUT') clubDebtStartReset();
  diaryLinksAuthEvent(ev, session);
}

// Администратор может посмотреть экраны гостя, родителя и ребенка: это только предпросмотр, права остаются администраторскими (проверяет база).
// onOpenLost — сессия оказалась недействительной еще при открытии: App один раз входит автоматически (#1286).
export function Shell({ onReenter = closeApp, onOpenLost }: { onReenter?: () => void; onOpenLost?: () => void } = {}) {
  const [actor] = useState(createShellActor);
  const epoch = useSyncExternalStore(actor.subscribe, actor.version, actor.version);
  useEffect(() => {
    const sub = supabase.auth.onAuthStateChange?.((ev: string, session: ShellSession) => {
      if (actor.observe(ev, session)) clearNavStorage();
      if (ev === 'SIGNED_OUT') void cleanDrafts().catch(() => {});
      resetUserCaches(ev, session);
    });
    return () => sub?.data?.subscription?.unsubscribe();
  }, [actor]);
  const reopen = actor.expected() === null && !actor.opened() ? onOpenLost : undefined;
  useEffect(() => { reopen?.(); }, [reopen]);
  if (reopen) return <Splash />;
  // Explicit re-entry only: this is not a profile-read retry and does not exchange a token here.
  if (actor.expected() === null) {
    return <Message title={tr('Профиль недоступен')}
      text={tr('Сессия закончилась. Закройте приложение и откройте снова.')}
      action={{ label: tr('Войти снова'), run: onReenter }} />;
  }
  // Never reuse a profile, navigation stack, or mounted journal from another actor.
  return <AccountShell key={epoch} actor={actor} epoch={epoch} />;
}

function AccountShell({ actor, epoch }: { actor: ShellActor; epoch: number }) {
  const [rosterWork] = useState(createExtraRosterWork); // AccountShell is keyed by the authenticated actor epoch.
  const [preview, setPreview] = useState<Role | null>(null);
  const diaryActor = useMemo(() => ({ actor, epoch, enabled: preview === null }), [actor, epoch, preview]);
  return (
    <NavProvider initial="home">
      {preview && (
        <div role="status" style={{ position: 'sticky', top: 0, zIndex: 20, display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', padding: '8px 16px', background: 'var(--ks-primary, #14213d)', color: 'var(--ks-on-primary, #fff)', fontSize: 14 }}>
          <span>{tr('Режим просмотра: {x}', { x: tr(PREVIEW_LABEL[preview]) })}</span>
          <button type="button" className="ks-btn sm" style={{ width: 'auto' }} onClick={() => setPreview(null)}>{tr('Выйти')}</button>
        </div>
      )}
      <ExtraRosterContext.Provider value={rosterWork}>
        <DiaryActorScope.Provider value={diaryActor}>
          <ShellInner preview={preview} setPreview={setPreview} actor={actor} epoch={epoch} />
        </DiaryActorScope.Provider>
      </ExtraRosterContext.Provider>
      <DirtyGuardHost />
    </NavProvider>
  );
}

function ShellInner({ preview, setPreview, actor, epoch }: {
  preview: Role | null; setPreview: (r: Role | null) => void; actor: ShellActor; epoch: number;
}) {
  useSyncExternalStore(onCurrency, currency, currency); // смена валюты клуба перерисовывает суммы
  useSyncExternalStore(onClubZone, clubZone, clubZone); // смена пояса клуба перерисовывает даты и время
  const [adminReal, setAdmin] = useState(false);
  const [assigned, setCoachGroups] = useState<CoachGroup[]>([]);
  const [available, setAllGroups] = useState<CoachGroup[]>([]); // все группы: администратору и тренеру (тренеры ведут все группы, миграция 0042)
  const [bar, setBar] = useState<SectionId[]>(DEFAULT_BAR); // разделы администратора на нижней панели (настройка «Меню»)
  const [menuKey, setMenuKey] = useState(0);
  const [appOwner, setAppOwner] = useState(false); // владелец приложения открыл общий бот клубов (0450)
  const [hasKidsReal, setHasKids] = useState(true); // пока не знаем — не прячем вкладку
  const [kidsLinked, setKidsLinked] = useState(false); // главная увидела детей, привязанных уже после загрузки профиля
  const onKids = useCallback(() => setKidsLinked(true), []);
  const [loaded, setLoaded] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const recoverTried = useRef(false);
  const [roleReal, setRole] = useState<Role | null>(null);
  const [changingRole, setChangingRole] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null); // понятная ошибка перехода в гостя (#705)
  const guestBusy = useRef(false);
  const [childPlayer, setChildPlayer] = useState<ChildPlayer | null>(null); // игрок, к которому привязан аккаунт ребенка
  const [childLoaded, setChildLoaded] = useState(false);
  const [childKey, setChildKey] = useState(0);
  const [tabRaw, setTab] = useActiveRoot<Tab>('home'); // раздел и его стек живут в слое навигации (src/nav)
  const [uid, setUid] = useState<string | null>(null);
  const cashScope = useMemo(() => ({ id: uid, current: () => actor.isCurrent(epoch) && actor.expected() === uid, signal: actor.signal() }), [actor, epoch, uid]);
  const [parentMode, setParentModeState] = useState<boolean>(() => readParentMode());
  // локальный администратор (#321): свои локации, только касса
  const [locations, setLocations] = useState<string[]>([]);
  const [clubId, setClubId] = useState<string | null>(null);
  const [menuClub, setMenuClub] = useState<{ id: string; uid: string; profileClubId: string | null; menuKey: number; epoch: number } | null>(null);
  const orderActorCurrent = useCallback(() => actor.isCurrent(epoch), [actor, epoch]);
  const source = useGroupOrderSource(loaded && !profileError && (adminReal || assigned.length || locations.length) ? uid : null, clubId, orderActorCurrent);
  const { sortGroups } = source.order;
  const coachGroups = useMemo(() => sortGroups(assigned), [assigned, sortGroups]);
  const allGroups = useMemo(() => {
    const all = sortGroups(available);
    if (adminReal) return all;
    const mine = new Set(assigned.map(g => g.id));
    return [...all.filter(g => mine.has(g.id)), ...all.filter(g => !mine.has(g.id))];
  }, [available, assigned, adminReal, sortGroups]);

  // «Группы» (0421): новая или измененная группа сразу видна в остальных разделах; сбой оставляет прежний список
  const reloadGroups = useCallback(() => {
    void Promise.resolve(supabase.from('groups').select('id, name, plays_matches').order('name')).then(r => {
      if (actor.isCurrent(epoch) && !r.error) setAllGroups((r.data ?? []) as CoachGroup[]);
    }, () => undefined);
  }, [actor, epoch]);

  // в предпросмотре администратор «становится» выбранной ролью без детей и без групп
  const admin = adminReal && !preview;
  const hasKids = hasKidsReal && !preview;
  const role = preview ?? roleReal;
  const startPreview = (r: Role) => {
    setPreview(r);
    setChangingRole(false);
    setTab(r === 'parent' || r === 'child' ? 'home' : 'about');
  };
  // Родитель без ребенка может стать гостем: роль только подсказка интерфейса, права она не меняет
  const becomeGuest = async () => {
    if (guestBusy.current) return; // двойное нажатие во время запроса
    guestBusy.current = true;
    setGuestError(null);
    try {
      // saveMyRole не бросает: ошибка RPC и сетевой сбой приходят как { ok: false, message } (#705)
      const res = await saveMyRole('guest');
      if (!res.ok) return setGuestError(tr(res.text));
      setRole('guest');
      setTab('about');
    } finally {
      guestBusy.current = false;
    }
  };
  const exitPreview = () => {
    setPreview(null);
    setTab('more');
  };
  // Штатный полный вход по подписанным initData: он же безопасно досоздает отсутствующую строку users (#816).
  const recoverProfile = useCallback(async (): Promise<string | null> => {
    if (recoverTried.current || !actor.isCurrent(epoch) || actor.expected() === null) return null;
    recoverTried.current = true;
    const data = initData();
    if (!data) return null;
    try {
      await signInWithTelegram(data);
      if (!actor.isCurrent(epoch)) return null;
      const again = await supabase.auth.getUser();
      if (again.error) console.error('профиль: getUser после входа', again.error);
      return again.error ? null : (again.data.user?.id ?? null);
    } catch (e) {
      console.error('профиль: повторный вход', e);
      return null;
    }
  }, [actor, epoch]);
  const retryProfile = () => {
    recoverTried.current = false;
    setProfileError(null);
    setLoaded(false);
    setReloadKey(k => k + 1);
  };
  useEffect(() => {
    let active = true;
    const current = () => active && actor.isCurrent(epoch);
    const failSections = (what: string, e: unknown) => { // разделы неизвестны: ошибка с повтором, а не пустое состояние (#1360)
      console.error(`профиль: ${what}`, e);
      setProfileError(errMsg(e));
      setLoaded(true);
    };
    const authUnavailable = () => {
      if (!current()) return;
      setProfileError(PROFILE_ERR_AUTH);
      setLoaded(true);
    };
    void (async () => {
      setProfileError(null);
      if (actor.expected() === null) return authUnavailable();
      const auth = await supabase.auth.getUser();
      if (!current()) return;
      if (auth.error) console.error('профиль: getUser', auth.error);
      let userId = auth.error ? null : (auth.data.user?.id ?? null);
      // Recovery is only the existing boot path, not a response to a known account change.
      if (!userId && epoch === 0 && (!auth.error || auth.error.name === 'AuthSessionMissingError')) userId = await recoverProfile();
      if (!current()) return;
      if (!userId || !actor.confirm(userId, epoch)) return authUnavailable();
      setUid(userId);
      clearNavStorage(userId); // состояние другого пользователя на этом устройстве удаляем
      const read = (id: string) => supabase.from('users').select('is_admin, chosen_role, club_id').eq('id', id).maybeSingle();
      // RLS: пользователь читает только свою строку; флаг и роль — только подсказка для меню, права проверяет база
      let r = await read(userId);
      if (!current()) return;
      // Сессия жива, а строки нет: один раз проходим полный вход и перечитываем профиль. Это не выбор роли.
      if (epoch === 0 && !r.error && !r.data && !recoverTried.current) {
        const recoveredId = await recoverProfile();
        if (!current()) return;
        if (recoveredId) {
          if (!actor.confirm(recoveredId, epoch)) return authUnavailable();
          userId = recoveredId;
          setUid(userId);
          clearNavStorage(userId);
          r = await read(userId);
          if (!current()) return;
        }
      }
      if (r.error) {
        console.error('профиль: чтение users', r.error);
        setProfileError(errMsg(r.error));
        setLoaded(true);
        return;
      }
      if (!r.data) {
        setProfileError(PROFILE_ERR_MISSING);
        setLoaded(true);
        return;
      }
      if (draftsEnabled) void cleanDrafts(r.data.club_id ? userId + '/' + r.data.club_id : undefined).catch(() => {});
      setClubId(r.data.club_id ?? null);
      setRole((r.data.chosen_role as Role | null) ?? null);
      const isAdm = Boolean(r.data.is_admin);
      // у администратора вкладка «Ребенок» нужна, только если он сам родитель
      // дети по серверному списку (my_children, 0215): тот же предикат доступа, что в RLS; ошибка не открывает вкладку «Ребенок»
      const [mine, currencyError, debtStartError, ownerAdmin] = await Promise.all([loadMyChildren(), loadClubCurrency(userId), loadClubDebtStart(), showAppOwnerAdmin()]);
      if (!current()) return;
      if (ownerAdmin) { // админке данные клуба не нужны
        setHasKids(false); // ссылки родителя здесь не открываются
        setAppOwner(true);
        setLoaded(true);
        return;
      }
      if (debtStartError) return failSections('начало долгов', debtStartError); // долги от чужого месяца не показываем (0486)
      if (currencyError) return failSections('валюта клуба', currencyError); // суммы без верной валюты не показываем (0423)
      // #1360: ошибка чтения детей, групп тренера или локаций не равна «ничего нет»: иначе родитель или тренер молча попадает в чужой набор разделов
      if (mine.error) return failSections('список детей', mine.error);
      const kidsCount = mine.kids?.length ?? 0;
      setHasKids(kidsCount > 0);
      // тренер — тот, кому администратор назначил группы (coach_groups); каждый видит только свои строки
      const cg = await supabase.from('coach_groups').select('groups(id, name, plays_matches)').eq('user_id', userId);
      if (!current()) return;
      if (cg.error) return failSections('группы тренера', cg.error);
      const mineGroups = ((cg.data ?? []) as unknown as { groups: CoachGroup | null }[]).map(x => x.groups).filter((g): g is CoachGroup => Boolean(g));
      setCoachGroups(mineGroups);
      if (isAdm || mineGroups.length) {
        // тренеры видят и ведут все группы (миграция 0042): свои идут первыми
        const ag = await supabase.from('groups').select('id, name, plays_matches').order('name');
        if (!current()) return;
        setAllGroups((ag.data ?? []) as CoachGroup[]);
      } else setAllGroups([]);
      setAdmin(isAdm);
      let locs: string[] = [];
      if (!isAdm) {
        const lr = await supabase.rpc('my_locations');
        if (!current()) return;
        if (lr.error) return failSections('локации', lr.error);
        locs = (lr.data ?? []) as string[];
        setLocations(locs);
      }
      if (isAdm) setTab('sessions');
      else if (mineGroups.length) setTab('sessions'); // тренер — сразу на занятиях
      else if (locs.length) setTab('cash'); // локальный админ без групп — сразу в кассу
      else if (kidsCount === 0 && r.data.chosen_role === 'child') setTab('home');
      else if (kidsCount === 0 && r.data.chosen_role && r.data.chosen_role !== 'parent') setTab('about');
      setLoaded(true);
    })().catch(e => {
      if (!current()) return;
      console.error('профиль: загрузка', e);
      setProfileError(errMsg(e));
      setLoaded(true);
    });
    return () => { active = false; };
  }, [reloadKey, recoverProfile, actor, epoch]);
  useEffect(() => onClubDebtStartLost(e => { // «Повторить» загрузит профиль и месяц заново (0486)
    if (!actor.isCurrent(epoch)) return;
    console.error('профиль: начало долгов', e);
    setProfileError(errMsg(e));
    setLoaded(true);
  }), [actor, epoch]);
  useEffect(() => {
    if (!adminReal) return;
    let active = true;
    const current = () => active && !!uid && actor.isCurrent(epoch) && actor.expected() === uid;
    setMenuClub(null);
    void (async () => {
      const { id: cid, error: clubError } = await settingsClub();
      if (!current() || !uid || clubError || !cid) return;
      setMenuClub({ id: cid, uid, profileClubId: clubId, menuKey, epoch }); // тот же серверный my_club(), включая прежний fallback единственного клуба
      const st = await supabase.from('club_settings').select('value').eq('club_id', cid).eq('key', MENU_KEY).maybeSingle();
      if (!current()) return;
      if (!st.error) setBar(parseBar((st.data as { value: string } | null)?.value));
    })();
    return () => { active = false; };
  }, [adminReal, menuKey, uid, clubId, actor, epoch]);
  useEffect(() => {
    if (role !== 'child') return;
    void (async () => {
      const me = (await supabase.auth.getUser()).data.user?.id;
      if (!actor.isCurrent(epoch)) return;
      const l = me ? await supabase.from('child_links').select('players(id, full_name, groups(name))').eq('user_id', me).maybeSingle() : null;
      if (!actor.isCurrent(epoch)) return;
      const pl = (l?.data as { players: { id: string; full_name: string | null; groups: { name: string } | null } | null } | null)?.players;
      setChildPlayer(pl ? { id: pl.id, name: pl.full_name ?? '', group: pl.groups?.name ?? null } : null);
      setChildLoaded(true);
    })();
  }, [role, childKey, actor, epoch]);
  // Переключатель «Тренер / Родитель» нужен только тому, у кого есть и группы тренера, и привязанный ребенок
  const canSwitch = !admin && !preview && coachGroups.length > 0 && hasKids;
  const asParent = canSwitch && parentMode;
  const setMode = (parent: boolean) => {
    setParentModeState(parent);
    writeParentMode(parent);
    setTab(parent ? 'home' : 'sessions');
  };
  const tab: Tab = asParent && !['home', 'schedule', 'matches', 'payments', 'profile'].includes(tabRaw) ? 'home' : tabRaw;
  const coach = !admin && !preview && coachGroups.length > 0 && !asParent;
  // локальный админ (#321): касса своих локаций добавляется к разделам тренера или родителя
  const locAdmin = !admin && !preview && locations.length > 0 && !asParent;
  // Состояния разных пользователей и режимов (предпросмотр, «Родитель») не смешиваются
  // Разделы, доступные роли сейчас: после перезагрузки сохраненный раздел поднимается, только если он в этом списке (права проверяются заново)
  const guestOnly = !admin && !coach && !locAdmin && !hasKids;
  const fallbackOwnerClubId = menuClub && menuClub.uid === uid && menuClub.profileClubId === clubId && menuClub.menuKey === menuKey && menuClub.epoch === epoch ? menuClub.id : null;
  const ownerClubId = clubId ?? fallbackOwnerClubId;
  const ownerAccessScope = useMemo<OwnerAccessScope>(() => ({
    current: () => Boolean(uid && loaded && !profileError && !preview && actor.isCurrent(epoch) && actor.expected() === uid),
  }), [uid, ownerClubId, role, preview, admin, coach, locAdmin, loaded, profileError, actor, epoch]);
  const allowedRoots: string[] =
    guestOnly && role === 'child' ? ['home', 'matches', 'schedule', 'about', 'profile']
    : guestOnly && role !== 'parent' ? ['about', 'schedule']
    : admin ? [...bar, 'more']
    : coach ? [...COACH_BAR.map(i => i.value as string), ...(locAdmin ? ['cash'] : [])]
    : locAdmin ? ['cash', 'profile']
    : ['home', 'schedule', 'matches', 'payments', 'profile'];
  const navScope = uid && loaded ? `${uid}:${preview ?? (asParent ? 'parent' : 'real')}` : null;
  const navReady = useNavScope(navScope, { allowRoot: r => allowedRoots.includes(r) });
  // Ссылка t.me/<бот клуба>?startapp=camp_<имя> (условие 62): раз за запуск открываем «Профиль → О клубе → Winter Camp».
  // Обрабатывается здесь, а не на вкладке «Ребенок»: после перезапуска открыта последняя вкладка, и ссылка иначе молча терялась (04.12.2026)
  const navStore = useNavStore();
  // База сообщила, что клуб пользователя уже другой: кэши, навигация и профиль прежнего клуба сбрасываются, приложение открывается заново.
  const onClubChanged = useCallback(() => {
    const id = actor.expected();
    if (!id || !actor.renew(epoch)) return;
    clearNavStorage();
    resetUserCaches('SIGNED_OUT', null);
    resetUserCaches('SIGNED_IN', { user: { id } });
  }, [actor, epoch]);
  const isTodayActorCurrent = useCallback(() =>
    actor.isCurrent(epoch) && navScope !== null && navStore.getScope() === navScope,
  [actor, epoch, navScope, navStore]);
  // navReady истинно и пока область не задана (scope === null): ждем пользователя и профиль, иначе стек сбросится при смене области
  const canCampLink = Boolean(uid && loaded) && navReady && hasKids && allowedRoots.includes('profile');
  useEffect(() => {
    if (!canCampLink || !peekCampSlug() || !takeCampSlug()) return;
    navStore.backToRoot('profile');
    navStore.push('profile', { screen: 'p.view', params: { v: 'about' } });
    navStore.push('profile', { screen: 'ab.open', params: { id: 'camp' } });
    navStore.selectRoot('profile');
  }, [canCampLink, navStore]);
  // Кнопка «Открыть приложение» под сообщением о записи (?open=booking, docs/BOT_BOOKING_BUTTON_ACCEPTANCE.md, О1):
  // раз за запуск открываем «Расписание → Запись на занятия». Тренер с детьми сначала переходит в режим «Родитель».
  const canBookingLink = Boolean(uid && loaded) && navReady && hasKids && !admin && !preview;
  const scheduleAllowed = allowedRoots.includes('schedule');
  useEffect(() => {
    if (!canBookingLink || peekOpenTarget() !== 'booking') return;
    if (canSwitch && !parentMode) {
      setParentModeState(true);
      writeParentMode(true);
      return; // эффект повторится в режиме «Родитель»
    }
    takeOpenTarget();
    if (coach || !scheduleAllowed) return;
    navStore.backToRoot('schedule');
    navStore.setUi('schedule', 0, 'ps.tab', 'booking');
    navStore.selectRoot('schedule');
  }, [canBookingLink, canSwitch, parentMode, coach, scheduleAllowed, navStore]);
  // Ссылка t.me/<бот клуба>?startapp=equipment (docs/EQUIPMENT_LINK_ACCEPTANCE.md): родителя с ребенком ведем в «Профиль → Экипировка».
  // Без ребенка намерение помним на устройстве, пока администратор не подтвердит привязку: это может случиться и в следующем запуске.
  const canEquipmentLink = Boolean(uid && loaded) && !profileError && navReady && !preview;
  const profileAllowed = allowedRoots.includes('profile');
  const kidsReady = hasKids || kidsLinked;
  useEffect(() => {
    if (!canEquipmentLink || !uid) return;
    if (peekOpenTarget() === 'equipment') {
      takeOpenTarget();
      rememberEquipment(uid);
      if (guestOnly && role === 'guest') {
        setChangingRole(true); // гость сможет стать родителем
        return;
      }
    }
    if (!equipmentWanted(uid)) return;
    if (kidsReady) {
      if (canSwitch && !parentMode) {
        setParentModeState(true);
        writeParentMode(true);
        return; // эффект повторится в режиме «Родитель»
      }
      forgetEquipment();
      if (admin || coach || !profileAllowed) return;
      navStore.backToRoot('profile');
      navStore.push('profile', { screen: 'p.view', params: { v: 'equipment' } });
      navStore.selectRoot('profile');
      return;
    }
    // ждем привязку только от родителя и от того, кто сейчас выбирает роль
    if (!guestOnly || (role !== null && role !== 'parent' && !changingRole)) forgetEquipment();
  }, [canEquipmentLink, uid, kidsReady, canSwitch, parentMode, admin, coach, guestOnly, role, changingRole, profileAllowed, navStore]);
  // «Привязать ребенка» под напоминанием (?open=link, docs/LINK_REMINDER_ACCEPTANCE.md, Н8): родителя без ребенка ведем на главную, где поиск ребенка.
  // Сама привязка не создается. У кого ребенок уже есть, тот остается на обычном экране.
  const homeAllowed = allowedRoots.includes('home');
  useEffect(() => {
    if (!canEquipmentLink || peekOpenTarget() !== 'link') return;
    takeOpenTarget();
    if (role !== 'parent' || kidsReady || admin || coach || !homeAllowed) return;
    navStore.backToRoot('home');
    navStore.selectRoot('home');
  }, [canEquipmentLink, role, kidsReady, admin, coach, homeAllowed, navStore]);
  const cashItem = { value: 'cash' as Tab, label: tr('Касса'), icon: 'wallet' as const };
  if (!loaded) return <Splash />;
  if (profileError) return epoch > 0
    ? <Message title={tr('Профиль недоступен')} text={profileError}
        action={{ label: tr('Повторить'), run: retryProfile }} />
    : <Failure title={tr('Профиль недоступен')} text={profileError} onRetry={retryProfile} />;
  if (!navReady) return <Splash />;
  if (appOwner && uid) return <AppOwner accountId={uid} current={() => actor.isCurrent(epoch) && actor.expected() === uid} />;
  // Separate owner-only entry. Never grant the existing admin role or tabs.
  const diaryTop = navStore.top(tabRaw);
  const ownerDiaryMode = !preview && !asParent && role !== 'child';
  const openOwnerDiary = () => navStore.push(tabRaw, { screen: 'diary.owner' });
  const ownerEntry = ownerDiaryMode && <OwnerDiaryEntry onOpen={openOwnerDiary} />;
  if (ownerDiaryMode && diaryTop.screen === 'diary.owner') {
    return <OwnerDiaryWorkspace key={navScope ?? ''} onBack={() => navStore.back(tabRaw)}
      onOpen={cid => navStore.push(tabRaw, { screen: 'diary.owner.camp', params: { id: cid } })} />;
  }
  if (ownerDiaryMode && diaryTop.screen === 'diary.owner.camp' && diaryTop.params.id) {
    return <CampDiary ownerOnly cid={diaryTop.params.id} key={(navScope ?? '') + ':' + diaryTop.params.id} />;
  }
  // Роль спрашиваем при первом входе. Администратора, тренера с группами и тех, у кого уже есть дети, не трогаем.
  if (!admin && !coach && !locAdmin && !hasKids && (role === null || changingRole)) {
    return (
      <>{ownerEntry}<RoleSelect
        onDone={r => {
          setRole(r);
          setChangingRole(false);
          setTab(r === 'parent' || r === 'child' ? 'home' : 'about');
        }}
        onCancel={role ? () => setChangingRole(false) : undefined}
      /></>
    );
  }
  // Ребенок: свои баллы и матчи после ввода кода от родителя, плюс расписание клуба
  if (!admin && !coach && !locAdmin && !hasKids && role === 'child') {
    if (!childLoaded) return <Splash />;
    const ct: 'home' | 'matches' | 'schedule' | 'about' | 'profile' = tab === 'matches' || tab === 'schedule' || tab === 'about' || tab === 'profile' ? tab : 'home';
    const linked = childPlayer !== null;
    const cur = !linked && ct === 'matches' ? 'home' : ct;
    return (
      <>
        {ownerEntry}
        <MobileTabs
          label={tr('Разделы')}
          value={cur}
          onChange={setTab}
          items={[
            { value: 'home', label: tr('Главная'), icon: 'child' },
            ...(linked ? [{ value: 'matches' as const, label: tr('Матчи'), icon: 'trophy' as const }] : []),
            { value: 'schedule', label: tr('Расписание'), icon: 'calendar' },
            { value: 'about', label: tr('О клубе'), icon: 'info' },
            { value: 'profile', label: tr('Профиль'), icon: 'user' },
          ]}
        >
          {cur === 'home' ? (
            childPlayer ? <ChildHome player={childPlayer} /> : <ChildCode onLinked={() => setChildKey(k => k + 1)} />
          ) : cur === 'matches' && childPlayer ? (
            <ChildMatches player={childPlayer} />
          ) : cur === 'schedule' ? (
            linked ? <ChildSchedule key={childPlayer?.id} /> : <Schedule all editable={false} />
          ) : cur === 'profile' ? (
            <ChildProfile player={childPlayer} onChangeRole={() => (preview ? exitPreview() : setChangingRole(true))} />
          ) : (
            <About role={role} onChangeRole={() => (preview ? exitPreview() : setChangingRole(true))} />
          )}
        </MobileTabs>
      </>
    );
  }
  // Выбравшие не «Родитель» (и без детей) видят только открытую информацию
  if (!admin && !coach && !locAdmin && !hasKids && role !== 'parent') {
    return (
      <>
        {ownerEntry}
        <MobileTabs
          label={tr('Разделы')}
          value={tab === 'schedule' ? 'schedule' : 'about'}
          onChange={setTab}
          items={[
            { value: 'about', label: tr('О клубе'), icon: 'info' },
            { value: 'schedule', label: tr('Расписание'), icon: 'calendar' },
          ]}
        >
          {tab === 'schedule' ? <Schedule all editable={false} results={false} /> : <About role={role} onChangeRole={() => (preview ? exitPreview() : setChangingRole(true))} />}
        </MobileTabs>
      </>
    );
  }
  const screen =
    locAdmin && tab === 'cash' ? <LocationCash locations={locations} />
    : admin && tab === 'more' ? <More groups={allGroups} mine={coachGroups} bar={bar} canOpenGuardianCoverage={Boolean(clubId)} previewClubId={clubId} ownerClubId={ownerClubId} onMenuChanged={() => setMenuKey(k => k + 1)} onGroupsChanged={reloadGroups} onPreview={startPreview} clubEventActor={{ id: uid, current: isTodayActorCurrent, signal: actor.signal() }} />
    : admin && isSection(tab) ? <AdminSection key={tab} id={tab} groups={allGroups} mine={coachGroups} canOpenGuardianCoverage={Boolean(clubId)} previewClubId={clubId} onMenuChanged={() => setMenuKey(k => k + 1)} onGroupsChanged={reloadGroups} clubEventActor={{ id: uid, current: isTodayActorCurrent, signal: actor.signal() }} />
    : coach && tab === 'sessions' ? <CoachMarks groups={coachGroups} journalGroups={allGroups.length ? allGroups : coachGroups} isActorCurrent={isTodayActorCurrent} actorId={uid} actorSignal={actor.signal()} clubId={clubId} onClubChanged={onClubChanged} />
    : admin && tab === 'sessions' ? <Sessions groups={allGroups.length ? allGroups : coachGroups} admin={admin} />
    : (admin || coach) && tab === 'cmatches' ? <CoachMatches groups={allGroups.length ? allGroups : coachGroups} admin={admin} allTeams={!admin} mine={coachGroups} isActorCurrent={isTodayActorCurrent} />
    : coach && tab === 'group' ? <Group key={uid} groups={coachGroups} coach profileScope={{ actorId: uid, clubId, current: isTodayActorCurrent, signal: actor.signal() }} />
    : coach && tab === 'attendance' ? <Stats own />
    : coach && tab === 'more' ? <CoachMore key={uid} />
    : tab === 'schedule' ? (admin || coach || !hasKids ? <Schedule all={admin} results={!guestOnly} linkCta={!admin && !coach && !locAdmin && !hasKids} /> : <ParentSchedule competitionInvitesEnabled={!preview && !locAdmin && (asParent || role === 'parent')} />)
    : !admin && !coach && tab === 'matches' ? (!preview && (asParent || role === 'parent') ? <FamilyCompetitionMatches>{entry=><Matches competitionEntry={entry}/>}</FamilyCompetitionMatches> : <Matches />)
    : !admin && !coach && tab === 'profile' ? <Profile />
    : !admin && !coach && tab === 'payments' ? <Payments />
    : <Home isAdmin={admin} competitionInvitesEnabled={!preview && !admin && !coach && !locAdmin && (asParent || role === 'parent')} onKids={onKids} onGuest={admin || coach || preview ? undefined : becomeGuest} onChangeRole={admin || coach || locAdmin || hasKids || preview ? undefined : () => setChangingRole(true)} />;
  return (
    <>
      {canSwitch && (
        <div role="status" style={{ position: 'sticky', top: 0, zIndex: 20, display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', padding: '8px 16px', background: 'var(--ks-primary, #14213d)', color: 'var(--ks-on-primary, #fff)', fontSize: 14 }}>
          <span>{asParent ? tr('Режим: родитель') : tr('Режим: тренер')}</span>
          <button type="button" className="ks-btn sm" style={{ width: 'auto' }} onClick={() => setMode(!asParent)}>
            {asParent ? tr('Вернуться к тренеру') : tr('Кабинет родителя')}
          </button>
        </div>
      )}
      {(((admin || coach) && tab === 'more') || (!admin && !coach && tab === 'profile')) && ownerEntry}
      {guestError && <p className="error" role="alert" style={{ margin: '8px 16px' }}>{guestError}</p>}
      <MobileTabs
        label={tr('Разделы')}
        value={tab}
        onChange={setTab}
        items={
          admin
            ? adminBarItems(bar)
            : coach
              ? [...COACH_BAR, ...(locAdmin ? [cashItem] : [])]
              : locAdmin
                ? [cashItem, { value: 'profile' as Tab, label: tr('Профиль'), icon: 'user' as const }]
                : [
                  { value: 'home', label: tr('Ребенок'), icon: 'child' },
                  { value: 'schedule', label: tr('Расписание'), icon: 'calendar' },
                  { value: 'matches', label: tr('Матчи'), icon: 'trophy' },
                  { value: 'payments', label: tr('Оплата'), icon: 'wallet' },
                  { value: 'profile', label: tr('Профиль'), icon: 'user' },
                ]
        }
      ><OwnerAccessContext.Provider value={ownerAccessScope}><CashMutationScope.Provider value={cashScope}><GroupOrderContext.Provider value={source}><DraftOwner.Provider value={draftsEnabled && !preview && (admin || coach) && uid && clubId ? uid + '/' + clubId : ''}>{screen}</DraftOwner.Provider></GroupOrderContext.Provider></CashMutationScope.Provider></OwnerAccessContext.Provider></MobileTabs>
    </>
  );
}

// Без входа: приветственная страница; вход через виджет Telegram Login включается отдельно (имя бота и домен в BotFather)
function OutsideGate({ onUser }: { onUser: (u: Record<string, unknown>) => void }) {
  const [login, setLogin] = useState(false);
  if (login) {
    return (
      <>
        <BrowserLogin onUser={onUser} />
        <main className="page center">
          <button type="button" className="ks-btn secondary" onClick={() => setLogin(false)}>
            {tr('Назад')}
          </button>
        </main>
      </>
    );
  }
  return <Welcome onLogin={browserLoginEnabled ? () => setLogin(true) : undefined} />;
}

/** Текст ошибки входа: AuthError уже написан для пользователя (коды в detail идут в журнал), все остальное — по общим правилам. */
const loginError = (e: unknown): { kind: 'error'; text: string; title?: string; code?: string } => {
  if (e instanceof AuthError) {
    console.error('вход', e.code, e.detail);
    return { kind: 'error', text: e.text, title: e.title, code: e.code };
  }
  return { kind: 'error', text: errMsg(e) };
};

export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [autoEntry, setAutoEntry] = useState(true); // один автоматический вход на открытие, если сохраненная сессия недействительна

  const start = useCallback(async () => {
    setState({ kind: 'loading' });
    prepareTelegram();
    restoreTelegramColor(); // цвет клуба виден уже на заставке
    if (!configured) return setState({ kind: 'config' });
    try {
      if (await hasSession()) {
        const signed = openedByNewClubLink() ? initData() : null;
        if (signed) {
          // Сохраненная сессия Kickstart не должна закрывать ссылку на создание клуба (0457, Г7): кто и куда входит, решает сервер.
          try {
            await signInWithTelegram(signed);
          } catch (e) {
            if (e instanceof AuthError && ['create_club', 'other_club', 'club_link_inactive'].includes(e.code)) throw e;
            console.error('ссылка на создание клуба', e);
          }
        }
        void syncTelegramUsername(); // ник для связи тренера с родителем; сбой не мешает входу
        await restoreClubColor();
        return setState({ kind: 'ready' });
      }
      const data = initData();
      if (!data) return setState({ kind: 'outside' });
      await signInWithTelegram(data); // ник при входе сохраняет сама tg-auth
      await restoreClubColor();
      setState({ kind: 'ready' });
    } catch (e) {
      setState(e instanceof AuthError && e.code === 'create_club' ? { kind: 'create-club', move: e.detail === 'move' } : loginError(e));
    }
  }, []);

  useEffect(() => {
    void start();
  }, [start]);

  switch (state.kind) {
    case 'loading':
      return <Splash />;
    case 'config':
      return <Message title="Приложение не настроено" text="Не заданы VITE_SUPABASE_URL и VITE_SUPABASE_PUBLISHABLE_KEY." />;
    case 'outside':
      return (
        <OutsideGate
          onUser={u => {
            setState({ kind: 'loading' });
            signInWithWidget(u).then(
              () => setState({ kind: 'ready' }),
              e => setState(loginError(e)),
            );
          }}
        />
      );
    case 'create-club':
      return <CreateClub move={state.move} onDone={() => setState({ kind: 'ready' })} onRefused={e => setState(loginError(e))} />;
    case 'error':
      if (state.code === 'club_link_inactive' && sharedBotAddress()) return <ClubEntry inactive retry={() => void start()} />;
      if (state.code === 'no_club_invite' && sharedBotAddress()) return <ClubEntry retry={() => void start()} />;
      return <Message title={state.title ?? tr('Не получилось войти')} text={state.text} action={{ label: tr('Повторить'), run: () => void start() }} />;
    case 'ready':
      return <Shell onOpenLost={autoEntry && inTelegram() ? () => { setAutoEntry(false); void start(); } : undefined} onReenter={() => {
        // A fresh Telegram opening uses the normal signed-entry path, not the old shell.
        if (inTelegram()) closeApp();
        else setState({ kind: 'outside' });
      }} />;
  }
}
