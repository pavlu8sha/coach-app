import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabase';

type Report = 'owner_direction_report' | 'owner_report_summary';
type Result<T> = { data?: T; err?: string; denied?: boolean };

/** Only read reports. Writes and explicit refreshes must never be delayed. */
export function useOwnerPeriod<T>(rpc: Report, from: string, to: string, valid: boolean,
  message: (reason: string) => string, revision = 0): Result<T> {
  const request = useMemo(() => ({ rpc, from, to, valid, revision }), [rpc, from, to, valid, revision]);
  const previous = useRef(request);
  const [snapshot, setSnapshot] = useState<{ request: typeof request; result: Result<T> }>();
  useEffect(() => {
    const last = previous.current;
    previous.current = request;
    if (!request.valid) return;
    const controller = new AbortController();
    const publish = (result: Result<T>) => {
      if (!controller.signal.aborted) setSnapshot({ request, result });
    };
    async function read() {
      try {
        const { data, error } = await supabase.rpc(request.rpc, {
          p_from: request.from, p_to: request.to,
        }).abortSignal(controller.signal);
        if (error?.code === '42501' || (error && /forbidden/i.test(error.message))) {
          publish({ denied: true });
        } else if (error || !data) {
          publish({ err: message(error?.message ?? 'network') });
        } else {
          publish({ data: data as T });
        }
      } catch {
        publish({ err: message('network') });
      }
    }
    // A pair of quick date edits should not query the intermediate range.
    const editing = last.from !== request.from || last.to !== request.to;
    let timer: number | undefined;
    if (editing) timer = window.setTimeout(read, 180);
    else void read();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [request, message]);

  // Hide the old period even on the render before effect cleanup.
  return snapshot?.request === request ? snapshot.result : {};
}
