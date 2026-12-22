import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';

/** Доступные филиалы приема и филиал группы игрока (home). null вместо списка: филиалы не прочитаны. */
type Branches = { options: string[]; home: string } | null;

const loadBranches = async (pid: string): Promise<Branches> => {
  const [list, own] = await Promise.all([
    Promise.resolve(supabase.rpc('payment_intake_branches', { pid })).catch(() => null),
    Promise.resolve(supabase.rpc('player_location', { pid })).catch(() => null),
  ]);
  if (!list || list.error || !Array.isArray(list.data) || !list.data.every((x: unknown) => typeof x === 'string')) return null;
  const options = list.data as string[];
  // Филиал игрока только подставляется в выбор. Не прочитан или недоступен этому администратору: не угадываем, выбирают вручную.
  return { options, home: own && !own.error && options.includes(own.data) ? own.data : '' };
};

export function usePaymentIntakeBranch(playerId: string | null) {
  const [state, setState] = useState<{ player: string; data: Branches } | null>(null);
  const [selection, setSelection] = useState<{ player: string; branch: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<{ player: string; result: Promise<Branches> } | null>(null);
  useEffect(() => {
    if (!playerId) return;
    let live = true;
    const done = (data: Branches) => { if (live) setState({ player: playerId, data }); };
    const result = loadBranches(playerId);
    const request = { player: playerId, result };
    pending.current = request;
    void result.then(done);
    return () => { live = false; if (pending.current === request) pending.current = null; };
  }, [playerId, attempt]);
  const loaded = state?.player === playerId;
  const data = loaded && state ? state.data : null;
  const options = data ? data.options : null;
  const pick = ({ options: list, home }: NonNullable<Branches>) => {
    if (list.length === 1) return list[0];
    const chosen = selection?.player === playerId ? selection.branch : home;
    return list.includes(chosen) ? chosen : '';
  };
  const value = data ? pick(data) : '';
  const branch = value || null;
  const ready = Boolean(options && (options.length === 0 || branch));
  const label = tr('Филиал приема');
  const resolve = async () => {
    const request = pending.current;
    const got = loaded ? data : request?.player === playerId ? await request.result : null;
    if (!got || (request && pending.current !== request)) return null;
    // Подставленный филиал записываем, только если он уже был показан: снимок филиала в платеже неизменяем.
    const actual = pick(loaded ? got : { ...got, home: '' }) || null;
    if (got.options.length > 1 && !actual) return null;
    return { branch: actual, detail: [label, actual ?? tr('Не указан')] as [string, string] };
  };
  return {
    resolve,
    branch,
    ready,
    detail: [label, branch ?? tr('Не указан')] as [string, string],
    problem: options ? tr('Выберите филиал приема платежа.') : tr('Не удалось получить филиалы приема. Повторите загрузку.'),
    field: !playerId ? null : !loaded ? <p role="status">{tr('Загрузка…')}</p>
      : !options ? <p role="alert">{tr('Не удалось получить филиалы приема. Повторите загрузку.')}{' '}
        <button type="button" className="ks-back" onClick={() => { setState(null); setAttempt(n => n + 1); }}>{tr('Повторить')}</button></p>
      : options.length === 0 ? <p className="ks-muted">{label}: {tr('Не указан')}</p>
      : options.length === 1 ? <p className="ks-muted">{label}: {branch}</p>
      : <label className="field">{label}<select value={value} onChange={e => setSelection({ player: playerId, branch: e.target.value })}>
          <option value="">{tr('Выберите филиал приема платежа.')}</option>
          {options.map(x => <option key={x}>{x}</option>)}
        </select></label>,
  };
}
