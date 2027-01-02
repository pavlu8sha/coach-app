import { supabase } from './supabase';

export interface Slot { id: string; weekday: number; starts_at: string; ends_at: string | null; location: string | null; kind: string; coaches: string | null }
export interface Match { id: string; played_on: string; opponent: string | null; goals_for: number | null; goals_against: number | null }
export interface GroupView { id: string; name: string; kids: string[]; slots: Slot[]; upcoming: Match[]; results: Match[] }
type SlotRow = Slot & { group_id: string };

const GROUP_CHUNK = 20; // bounded URL even on the administrator's club-wide view
const PAGE = 500; // bounded result per HTTP response; exact count avoids a silently truncated batch
const PARALLEL = 4; // shared bound across both slot and match reads

// Keep the established team matching (U10-A also sees U10); don't combine unlike sets
// into one common limit. A group without a name still has slots but no match query.
const teamsOf = (name: string) => [...new Set([name, name.replace(/-[ABC]$/, '')])];

export async function loadScheduleDetails(groups: GroupView[], current: () => boolean, today: () => string, signal = new AbortController().signal): Promise<void> {
  const jobs: (() => Promise<void>)[] = [];
  const byId = new Map(groups.map(g => [g.id, g]));
  const ids = [...byId.keys()];
  let stopped = false;
  const check = () => { if (stopped || signal.aborted || !current()) throw new Error('Schedule read superseded'); };
  for (let i = 0; i < ids.length; i += GROUP_CHUNK) {
    const chunk = ids.slice(i, i + GROUP_CHUNK);
    jobs.push(async () => {
      const selected = new Set(chunk);
      const seen = new Set<string>();
      let total: number | null = null;
      for (;;) {
        check();
        const r = await supabase.from('weekly_schedule')
          .select('id, group_id, weekday, starts_at, ends_at, location, kind, coaches', { count: 'exact' })
          .in('group_id', chunk)
          .order('group_id').order('weekday').order('starts_at').order('id')
          .range(seen.size, seen.size + PAGE - 1).abortSignal(signal);
        check();
        if (r.error) throw r.error;
        if (!Array.isArray(r.data) || typeof r.count !== 'number' || !Number.isSafeInteger(r.count) || r.count < 0 ||
            (total !== null && total !== r.count) || r.data.length > PAGE || seen.size + r.data.length > r.count) {
          throw new Error('Schedule read incomplete');
        }
        total = r.count;
        for (const row of r.data as SlotRow[]) {
          if (!row.id || seen.has(row.id) || !selected.has(row.group_id)) throw new Error('Schedule read incomplete');
          seen.add(row.id);
          const { group_id, ...slot } = row;
          byId.get(group_id)!.slots.push(slot);
        }
        if (seen.size === total) break;
        if (!r.data.length) throw new Error('Schedule read incomplete');
      }
    });
  }

  const byTeams = new Map<string, { teams: string[]; groups: GroupView[] }>();
  for (const g of groups) {
    if (!g.name) continue;
    const teams = teamsOf(g.name);
    const key = JSON.stringify([...teams].sort());
    const same = byTeams.get(key);
    if (same) same.groups.push(g);
    else byTeams.set(key, { teams, groups: [g] });
  }
  for (const entry of byTeams.values()) jobs.push(async () => {
    check();
    const r = await supabase.from('matches')
      .select('id, played_on, opponent, goals_for, goals_against')
      .in('team', entry.teams).order('played_on', { ascending: false }).limit(40).abortSignal(signal);
    check();
    if (r.error) throw r.error;
    const rows = (r.data ?? []) as Match[];
    const t = today();
    for (const g of entry.groups) {
      g.upcoming = rows.filter(row => row.played_on >= t && row.goals_for === null).reverse().slice(0, 5);
      g.results = rows.filter(row => row.goals_for !== null && row.goals_against !== null).slice(0, 3);
    }
  });

  let next = 0;
  const work = async () => {
    while (!stopped && current() && next < jobs.length) {
      const job = jobs[next++];
      try { await job(); }
      catch (e) { stopped = true; throw e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, work));
}
