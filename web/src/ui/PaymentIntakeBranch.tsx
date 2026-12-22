import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';

export function usePaymentIntakeBranch(playerId: string | null) {
  const [state, setState] = useState<{ player: string; options: string[] | null } | null>(null);
  const [selection, setSelection] = useState<{ player: string; branch: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<{ player: string; result: Promise<string[] | null> } | null>(null);
  useEffect(() => {
    if (!playerId) return;
    let live = true;
    const done = (options: string[] | null) => { if (live) setState({ player: playerId, options }); };
    const result = Promise.resolve(supabase.rpc('payment_intake_branches', { pid: playerId }))
      .then(r => !r.error && Array.isArray(r.data) && r.data.every(x => typeof x === 'string') ? r.data as string[] : null, () => null);
    const request = { player: playerId, result };
    pending.current = request;
    void result.then(done);
    return () => { live = false; if (pending.current === request) pending.current = null; };
  }, [playerId, attempt]);
  const loaded = state?.player === playerId;
  const options = loaded && state ? state.options : null;
  const chosen = selection?.player === playerId ? selection.branch : '';
  const value = options?.length === 1 ? options[0] : options?.includes(chosen) ? chosen : '';
  const branch = value || null;
  const ready = Boolean(options && (options.length === 0 || branch));
  const label = tr('Филиал приема');
  const resolve = async () => {
    const request = pending.current;
    const list = loaded ? options : request?.player === playerId ? await request.result : null;
    if (!list || (request && pending.current !== request)) return null;
    const actual = list.length === 1 ? list[0] : list.includes(chosen) ? chosen : null;
    if (list.length > 1 && !actual) return null;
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
