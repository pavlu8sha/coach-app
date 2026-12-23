import { useGroupOrder } from '../lib/groupOrder';
import { useEffect, useState } from 'react';
import { errMsg } from '../lib/coach';
import { canonicalLocation } from '../lib/branches';
import { useTrainerOptions } from '../lib/trainerOptions';
import { loadMyChildren } from '../lib/myChildren';
import { supabase } from '../lib/supabase';
import { currentUserId } from '../lib/auth';
import { EmptyState } from '../ui/components';
import { Failure, Loading } from './Message';
import SlotEdit, { type SlotForm } from './SlotEdit';
import DayChange from './DayChange';
import ScheduleHoliday from './ScheduleHoliday';
import NoChildEmpty, { loadNoChildLink, type NoChildLink } from './NoChildEmpty';
import { tr } from '../i18n';

interface Slot { id: string; weekday: number; starts_at: string; ends_at: string | null; location: string | null; kind: string; coaches: string | null }
interface Match { id: string; played_on: string; opponent: string | null; goals_for: number | null; goals_against: number | null }
interface GroupView { id: string; name: string; kids: string[]; slots: Slot[]; upcoming: Match[]; results: Match[] }

const DAYS = ['', tr('Пн'), tr('Вт'), tr('Ср'), tr('Чт'), tr('Пт'), tr('Сб'), tr('Вс')];
const hm = (t: string | null) => (t ? t.slice(0, 5) : '');
const fmtDate = (iso: string) => iso.split('-').reverse().slice(0, 2).join('.');
// матчи команды ведутся без суффикса группы: у U10-A матчи команды «U10»
const teamsOf = (name: string) => [...new Set([name, name.replace(/-[ABC]$/, '')])];
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD по местному времени телефона
// ближайшая дата (сегодня или позже) с этим днем недели 1 (пн) … 7 (вс)
const nextDay = (weekday: number) => {
  const d = new Date();
  d.setDate(d.getDate() + ((weekday - (((d.getDay() + 6) % 7) + 1) + 7) % 7));
  return d.toLocaleDateString('en-CA');
};

// Расписание и матчи групп, в которых играют дети текущего пользователя.
// heading=false: заголовок рисует экран-обертка («Расписание» родителя с переключателем вкладок, #1044)
// linkCta: оболочка родителя без привязанного ребенка (#730): пустое расписание ведет в поиск ребенка или показывает статус запроса
export default function Schedule({ all = false, editable = all, results = true, heading = true, linkCta = false }: { all?: boolean; editable?: boolean; results?: boolean; heading?: boolean; linkCta?: boolean }) {
  const { sortGroups } = useGroupOrder();
  const [groups, setGroups] = useState<GroupView[] | null>(null);
  const [ungrouped, setUngrouped] = useState<string[]>([]); // привязанные дети без группы (#733): не прячем и не выдаем за «связь не подтверждена»
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<{ group: string; slot: SlotForm; key: string } | null>(null);
  const [dayChange, setDayChange] = useState<{ group: GroupView; date: string } | null>(null);
  const trainers = useTrainerOptions(editable); // один раз на экран: форма тренировки не ждет список
  const [holiday, setHoliday] = useState(false);
  const [link, setLink] = useState<NoChildLink>('unknown');

  useEffect(() => {
    void (async () => {
      const byGroup = new Map<string, GroupView>();
      const noGroup: string[] = [];
      if (all) {
        // администратор: расписание всех групп
        const gr = await supabase.from('groups').select('id, name').order('name');
        if (gr.error) return setError(errMsg(gr.error));
        for (const x of (gr.data ?? []) as { id: string; name: string }[]) byGroup.set(x.id, { id: x.id, name: x.name, kids: [], slots: [], upcoming: [], results: [] });
      } else {
        const who = await currentUserId();
        if (who.error !== undefined) return setError(who.error);
        const me = who.id;
        const links = await loadMyChildren(); // доступ решает сервер (my_children, 0215), как RLS
        if (links.error) return setError(errMsg(links.error));
        for (const p of links.kids ?? []) {
          if (!p.group_id) {
            noGroup.push((p.full_name ?? '') as string);
            continue;
          }
          const g: GroupView = byGroup.get(p.group_id) ?? { id: p.group_id, name: p.group_name ?? '', kids: [], slots: [], upcoming: [], results: [] };
          g.kids.push(p.full_name);
          byGroup.set(p.group_id, g);
        }
      }
      const list = [...byGroup.values()];
      for (const g of list) {
        const sl = await supabase.from('weekly_schedule').select('id, weekday, starts_at, ends_at, location, kind, coaches').eq('group_id', g.id).order('weekday').order('starts_at');
        if (sl.error) return setError(errMsg(sl.error));
        g.slots = (sl.data ?? []) as Slot[];
        if (g.name) {
          const m = await supabase.from('matches').select('id, played_on, opponent, goals_for, goals_against').in('team', teamsOf(g.name)).order('played_on', { ascending: false }).limit(40);
          if (m.error) return setError(errMsg(m.error));
          const rows = (m.data ?? []) as Match[];
          const t = today();
          g.upcoming = rows.filter(r => r.played_on >= t && r.goals_for === null).reverse().slice(0, 5);
          g.results = rows.filter(r => r.goals_for !== null && r.goals_against !== null).slice(0, 3);
        }
      }
      // нет ни групп, ни детей без группы: состояние запросов на привязку грузим до показа, чтобы пустой экран не мигал (#730)
      if (!all && linkCta && !list.length && !noGroup.length) setLink(await loadNoChildLink());
      // у администратора не показываем группы, о которых ничего нет (архивные, пустые)
      setUngrouped(noGroup);
      setGroups(all ? list.filter(g => g.slots.length || g.upcoming.length || g.results.length || editable) : list);
    })();
  }, [all, reload, linkCta]);

  if (error) return <Failure title={tr('Не удалось загрузить расписание')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!groups) return <Loading title={heading ? tr('Расписание') : undefined} />;
  const nameList = ungrouped.filter(Boolean).join(', ');
  if (!groups.length && ungrouped.length) {
    // ребенок привязан, но группу ему еще не назначили: это не «связь не подтверждена»
    return (
      <main className="page">
        {heading && <h1>{tr('Расписание')}</h1>}
        <EmptyState icon="calendar" title={tr('Группа еще не назначена')} text={nameList ? tr('Расписание появится, когда администратор клуба назначит группу: {nameList}.', { nameList }) : tr('Расписание появится, когда администратор клуба назначит группу ребенку.')} />
      </main>
    );
  }
  if (!groups.length && !all && linkCta) return <main className="page">{heading && <h1>{tr('Расписание')}</h1>}<NoChildEmpty state={link} scope="schedule" /></main>;
  if (!groups.length) return <main className="page">{heading && <h1>{tr('Расписание')}</h1>}<EmptyState icon="box" title={tr('Пока пусто')} text={all ? tr('Расписание групп пока не опубликовано. Загляните позже.') : tr('Расписание появится, когда администратор подтвердит связь с ребенком.')} /></main>;

  const done = () => {
    setEditing(null);
    setReload(n => n + 1);
  };
  if (holiday) return <ScheduleHoliday onBack={() => setHoliday(false)} onSaved={() => setReload(n => n + 1)} />;
  if (dayChange) {
    return <DayChange groupId={dayChange.group.id} groupName={dayChange.group.name} date={dayChange.date} slots={dayChange.group.slots} onBack={() => setDayChange(null)} onSaved={() => setReload(n => n + 1)} />;
  }
  return (
    <main className="page">
      {heading && <h1>{tr('Расписание')}</h1>}
      {all && editable && <button type="button" className="ks-btn secondary" style={{ marginBottom: 12 }} onClick={() => setHoliday(true)}>{tr('Каникулы')}</button>}
      {(all ? sortGroups(groups) : groups).map(g => (
        <section className="ks-card" key={g.id}>
          <h2>{g.name}</h2>
          {g.kids.length > 0 && <p className="muted">{g.kids.join(', ')}</p>}

          <h3>{tr('Тренировки')}</h3>
          {g.slots.length === 0 && <p className="muted">{tr('Расписание пока не заполнено.')}</p>}
          <div>
            {g.slots.map(s => (
              <div className="ks-slot" key={s.id} style={editable && editing?.key === s.id ? { display: 'block' } : undefined}>
                {editable && editing?.key === s.id ? (
                  <SlotEdit groupId={g.id} initial={editing.slot} trainers={trainers} onDone={done} onCancel={() => setEditing(null)} />
                ) : (
                  <>
                    <span className="ks-slot-main">
                      <strong>{DAYS[s.weekday]}</strong> {hm(s.starts_at)}
                      {s.ends_at ? `–${hm(s.ends_at)}` : ''}
                      {(s.kind !== 'Групповая' || s.location) && (
                        <span className="ks-muted">
                          {[s.kind !== 'Групповая' ? s.kind : null, s.location ? canonicalLocation(s.location) : null].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </span>
                    {editable && (
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
                        <button className="ks-btn secondary sm" onClick={() => setEditing({ group: g.id, key: s.id, slot: s })}>
                          {tr('Изменить')}
                        </button>
                        {s.kind === 'Групповая' && !g.slots.some(o => o.kind === 'Групповая' && o.weekday === s.weekday && (o.starts_at < s.starts_at || (o.starts_at === s.starts_at && o.id < s.id))) && (
                          <button className="ks-btn secondary sm" aria-label={tr('На один день: {name}, {x} {x2}', { name: g.name, x: DAYS[s.weekday], x2: hm(s.starts_at) })} onClick={() => setDayChange({ group: g, date: nextDay(s.weekday) })}>
                            {tr('На один день')}
                          </button>
                        )}
                      </span>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
          {editable && (editing?.key === `new-${g.id}` ? (
            <SlotEdit groupId={g.id} initial={editing.slot} trainers={trainers} onDone={done} onCancel={() => setEditing(null)} />
          ) : (
            <button className="ks-btn secondary" style={{ marginTop: 10 }} onClick={() => setEditing({ group: g.id, key: `new-${g.id}`, slot: { weekday: 1, starts_at: '', ends_at: null, location: null, kind: 'Групповая', coaches: null } })}>
              {tr('Добавить тренировку')}
            </button>
          ))}

          {g.upcoming.length > 0 && (
            <>
              <h3>{tr('Ближайшие матчи')}</h3>
              <div>
                {g.upcoming.map(m => (
                  <div className="ks-slot" key={m.id}>
                    <span className="ks-slot-main">{m.opponent ?? tr('Соперник уточняется')}</span>
                    <span className="ks-slot-end">{fmtDate(m.played_on)}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {results && g.results.length > 0 && (
            <>
              <h3>{tr('Последние результаты')}</h3>
              <div>
                {g.results.map(m => (
                  <div className="ks-slot" key={m.id}>
                    <span className="ks-slot-main">{m.opponent ?? tr('Матч')}</span>
                    <span className="ks-slot-end">
                      {m.goals_for}:{m.goals_against} · {fmtDate(m.played_on)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      ))}
      {ungrouped.length > 0 && (
        <section className="ks-card" aria-label={tr('Дети без группы')}>
          <h2>{tr('Группа еще не назначена')}</h2>
          {nameList && <p className="muted">{nameList}</p>}
          <p className="muted">{tr('Расписание появится, когда администратор клуба назначит группу.')}</p>
        </section>
      )}
    </main>
  );
}
