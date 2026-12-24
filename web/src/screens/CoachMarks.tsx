import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { tr } from '../i18n';
import { tbilisiToday } from '../lib/campAttention';
import { clubChanged, loadToday } from '../lib/coachToday';
import { TodayMutationScope } from '../lib/todayMutationScope';
import { dirtyGuard, useNav, useNavStore } from '../nav';
import { SectionTabs } from '../ui/SectionTabs';
import CoachToday from './CoachToday';
import CoachWeek from './CoachWeek';
import Sessions from './Sessions';

type View = 'marks' | 'today' | 'week';
type Props = ComponentProps<typeof CoachToday> & { actorId: string | null; actorSignal: AbortSignal; isActorCurrent: () => boolean };

/** «Отметки» тренера: сразу список для отметки, «Сегодня» и «Неделя» рядом. Условия: docs/acceptance/coach-cabinet-finish-911.md, К18–К22, и coach-week-911.md. */
export default function CoachMarks(props: Props) {
  const { groups, journalGroups = groups, isActorCurrent, actorId, actorSignal, clubId, onClubChanged } = props;
  const nav = useNav();
  const store = useNavStore();
  const fromToday = nav.entries[1]?.screen.startsWith('today.') ?? false;
  const [view, setView] = useState<View>(fromToday ? 'today' : 'marks');
  const shown = fromToday ? 'today' : view;
  // «Сегодня» открывает занятие через те же поля списка: при возврате возвращаем то, что тренер выбрал сам.
  const picked = useRef<Record<string, unknown>>({});

  // Список показываем сразу. Клуб сверяется рядом, а запись в чужой клуб отклоняет сама база.
  const confirmClub = useCallback(async () => {
    if (!isActorCurrent()) return;
    const r = await loadToday('context', clubId, isActorCurrent, { id: actorId, clubId: clubId ?? null, current: isActorCurrent, signal: actorSignal });
    if (isActorCurrent() && clubChanged(r.error)) onClubChanged?.();
  }, [actorId, actorSignal, clubId, isActorCurrent, onClubChanged]);
  const writer = useMemo(() => ({ id: actorId, current: isActorCurrent, signal: actorSignal, rejected: () => { void confirmClub(); } }),
    [actorId, actorSignal, isActorCurrent, confirmClub]);
  const readScope = useMemo(() => ({ id: actorId, clubId: clubId ?? null, current: isActorCurrent, signal: actorSignal }),
    [actorId, actorSignal, clubId, isActorCurrent]);
  useEffect(() => {
    if (shown !== 'marks') return;
    const check = () => { if (!document.hidden) void confirmClub(); };
    check();
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 60_000);
    return () => { document.removeEventListener('visibilitychange', check); clearInterval(timer); };
  }, [shown, confirmClub]);

  function change(next: View) {
    if (next === shown) return;
    dirtyGuard.leave(() => {
      if (!isActorCurrent()) return;
      const defaults = { date: tbilisiToday(), gid: '', all: false, tab: 'grp' };
      if (shown === 'marks') picked.current = Object.fromEntries(Object.keys(defaults).map(k => [k, store.getUi(nav.root, 0, k)]));
      if (next === 'marks') for (const [k, v] of Object.entries(defaults)) store.setUi(nav.root, 0, k, picked.current[k] ?? v);
      setView(next);
    });
  }

  return <SectionTabs<View> label={tr('Раздел отметок')} value={shown} onChange={change}
    items={[{ value: 'marks', label: tr('Отметки') }, { value: 'today', label: tr('Сегодня') }, { value: 'week', label: tr('Неделя') }]}
    header={tabs => nav.depth > 1 ? null : <div className="coach-switch">{tabs}</div>}>
    {shown === 'today' ? <CoachToday {...props} />
      : shown === 'week' ? <CoachWeek scope={readScope} onClubChanged={onClubChanged} />
      : <TodayMutationScope.Provider value={writer}><Sessions groups={journalGroups} /></TodayMutationScope.Provider>}
  </SectionTabs>;
}
