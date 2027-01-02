import { useEffect, useMemo, useRef, useState } from 'react';
import { locale, tr } from '../i18n';
import { monthIso } from './monthFormat';
import { monthYear } from './monthYear';
import { supabase } from './supabase';

const ERR: [string, string][] = [
  ['bad period', tr('Период указан неверно.')],
  ['ambiguous club', tr('У владельца несколько клубов: раздел пока не поддерживает такой случай.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
export const repErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');

type Report = 'owner_direction_report' | 'owner_report_summary';
type Result<T> = { data?: T; err?: string; denied?: boolean };

/** Only read reports. Writes and explicit refreshes must never be delayed. */
export function useOwnerPeriod<T>(rpc: Report, from: string, to: string, valid: boolean,
  revision = 0): Result<T> {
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
          publish({ err: error ? repErr(error.message) : repErr('network') });
        } else {
          publish({ data: data as T });
        }
      } catch {
        publish({ err: repErr('network') });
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
  }, [request]);

  // Hide the old period even on the render before effect cleanup.
  return snapshot?.request === request ? snapshot.result : {};
}

const names = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

export function useOwnerMonths(today: string, from: string) {
  const current = today.slice(0, 7);
  const selected = from.slice(0, 7);
  const loc = locale();
  return useMemo(() => {
    const [year, month] = current.split('-').map(Number);
    const values = new Set(Array.from({ length: 13 }, (_, i) => monthIso(new Date(year, month - 1 - i, 1))));
    if (/^\d{4}-\d{2}$/.test(selected)) values.add(selected + '-01');
    const fallback = loc === 'ka-GE' && Intl.DateTimeFormat.supportedLocalesOf(loc).length === 0;
    return [...values].sort().reverse().map(value => ({
      value,
      label: fallback ? `${tr(names[Number(value.slice(5, 7)) - 1])}, ${value.slice(0, 4)}` : monthYear(value, loc),
    }));
  }, [current, selected, loc]);
}
