import { useEffect, useState } from 'react';
import type { ShellActor } from './shellActor';
import { supabase } from './supabase';

interface Player { id: string; name: string; group: string | null }
type Result = { status: 'error' } | { status: 'ready'; player: Player | null };
type Snapshot = { uid: string; epoch: number; revision: number; result: Result };

// The shell has already confirmed uid with getUser. Never reuse a result after
// linking, retrying or switching accounts. Only a successful empty read is unlinked.
export function useChildLink(uid: string | null, actor: ShellActor, epoch: number) {
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  useEffect(() => {
    setSnapshot(null);
    if (!uid) return;
    let active = true;
    const current = () => active && actor.isCurrent(epoch) && actor.expected() === uid;
    const publish = (result: Result) => {
      if (current()) setSnapshot({ uid, epoch, revision, result });
    };
    if (current()) void (async () => {
      const { data, error } = await supabase.from('child_links')
        .select('players(id, full_name, groups(name))').eq('user_id', uid).maybeSingle();
      const row = data as { players: { id: string; full_name: string | null; groups: { name: string } | null } | null } | null;
      if (error || (row && !row.players?.id)) return publish({ status: 'error' });
      const p = row?.players;
      publish({ status: 'ready', player: p ? { id: p.id, name: p.full_name ?? '', group: p.groups?.name ?? null } : null });
    })().catch(() => publish({ status: 'error' }));
    return () => { active = false; };
  }, [uid, actor, epoch, revision]);

  const result = snapshot && snapshot.uid === uid && snapshot.epoch === epoch && snapshot.revision === revision
    ? snapshot.result : null;
  return { result, reload: () => setRevision(n => n + 1) };
}
