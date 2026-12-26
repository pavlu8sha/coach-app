import { useCallback, useEffect, useRef, useState } from 'react';
import { BackNav } from '../ui/nav';
import { clubEventErr, deadlineText, gel, num, whenText } from '../lib/clubEvents';
import { supabase } from '../lib/supabase';
import { useConfirm } from '../ui/ConfirmSheet';
import { EmptyState, Pill } from '../ui/components';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

// #1353: мероприятия клуба для родителя: условия, запись своего ребенка и отмена. Права, сроки и места решает сервер (0438).
interface Row {
  event_id: string; name: string; description: string | null; starts_on: string; starts_time: string | null; place: string | null; event_status: 'active' | 'cancelled';
  price: number | string; signup_deadline: string | null; cancel_deadline: string | null; free_places: number | null; player_id: string; player_name: string;
  state: 'none' | 'joined' | 'left' | 'cancelled_by_club'; can_join: boolean; can_leave: boolean; block: string | null;
}

function parentEventErr(m: string): string {
  if (m.includes('signup closed')) return tr('Запись на это мероприятие закрыта.');
  if (m.includes('event started')) return tr('Мероприятие уже началось.');
  if (m.includes('deadline passed')) return tr('Срок уже прошел. Напишите администратору клуба.');
  if (m.includes('not in group')) return tr('Мероприятие для другой группы.');
  if (m.includes('cancelled by club')) return tr('Запись отменил клуб. Напишите администратору.');
  if (m.includes('event not active')) return tr('Мероприятие отменено или завершено.');
  if (m.includes('Could not find the function')) return tr('Раздел еще не установлен в базе (миграция 0438).');
  return clubEventErr(m);
}

/** Почему кнопки нет: короткая подпись под именем ребенка. */
function blockText(r: Row): string | null {
  if (r.event_status === 'cancelled') return null;
  if (r.state === 'joined') return r.can_leave ? null : tr('Отменить запись уже нельзя. Напишите администратору клуба.');
  if (r.can_join || !r.block) return null;
  if (r.block === 'event full') return tr('Свободных мест нет.');
  return parentEventErr(r.block);
}

export default function ParentEvents({ onBack }: { onBack: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const { ask, dialog } = useConfirm();
  const alive = useRef(true);
  const run = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = useCallback(async () => {
    const n = ++run.current;
    const r = await Promise.resolve(supabase.rpc('parent_events')).catch(() => ({ data: null, error: { message: '' } }));
    if (!alive.current || n !== run.current) return;
    if (r.error) return setError(parentEventErr(r.error.message));
    if (!Array.isArray(r.data)) return setError(parentEventErr(''));
    setError(null);
    setRows(r.data as Row[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const act = async (r: Row, join: boolean) => {
    if (busy) return;
    const price = num(r.price);
    const yes = await ask({
      title: join ? tr('Записать на мероприятие?') : tr('Отменить запись?'),
      lines: [[tr('Мероприятие'), r.name], [tr('Ребенок'), r.player_name], [tr('Когда'), whenText(r.starts_on, r.starts_time)], ...(join ? [[tr('Стоимость'), price > 0 ? gel(price) : tr('Бесплатно')] as [string, string]] : [])],
      note: join ? (price > 0 ? tr('Сумма появится в ваших долгах. Оплату принимает администратор клуба.') : undefined) : tr('Внесенные деньги автоматически не возвращаются: о возврате договоритесь с администратором.'),
      confirmLabel: join ? tr('Записать') : tr('Отменить запись'), danger: !join,
    });
    if (!yes || !alive.current) return;
    setBusy(true);
    setNote(null);
    const res = await Promise.resolve(supabase.rpc(join ? 'parent_event_join' : 'parent_event_leave', { p_event: r.event_id, p_player: r.player_id })).catch(() => ({ error: { message: '' } }));
    if (!alive.current) return;
    setNote(res.error ? { ok: false, text: parentEventErr(res.error.message) }
      : { ok: true, text: join ? tr('{x}: запись на «{e}» есть.', { x: r.player_name, e: r.name }) : tr('{x}: запись на «{e}» отменена.', { x: r.player_name, e: r.name }) });
    await load();  // и после отказа: места и сроки могли измениться
    if (alive.current) setBusy(false);
  };

  const events = [...new Map((rows ?? []).map(r => [r.event_id, r])).values()];
  return (
    <main className="page">
      <BackNav onBack={onBack} />
      <h1>{tr('Мероприятия')}</h1>
      {note && <p className={note.ok ? 'ks-ok' : 'error'} role="status">{note.text}</p>}
      {error ? <Failure title={tr('Не удалось загрузить мероприятия')} text={error} onRetry={() => { setError(null); void load(); }} />
        : !rows ? <Loading />
        : events.length === 0 ? <EmptyState icon="calendar" title={tr('Мероприятий с записью пока нет')} text={tr('Когда клуб откроет запись, мероприятие появится здесь.')} />
        : events.map(e => (
          <section key={e.event_id} className="ks-card" aria-label={e.name} style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>{e.name}</h2>
            {e.event_status === 'cancelled' && <Pill tone="danger">{tr('Мероприятие отменено')}</Pill>}
            <p style={{ margin: '4px 0' }}>{[whenText(e.starts_on, e.starts_time), e.place].filter(Boolean).join(' · ')}</p>
            {e.description && <p className="muted" style={{ whiteSpace: 'pre-wrap', margin: '4px 0' }}>{e.description}</p>}
            {e.event_status === 'active' && (
              <p className="muted" style={{ margin: '4px 0 8px' }}>
                {[e.signup_deadline && tr('запись до {x}', { x: deadlineText(e.signup_deadline) }),
                  e.cancel_deadline && e.cancel_deadline !== e.signup_deadline && tr('отмена до {x}', { x: deadlineText(e.cancel_deadline) }),
                  e.free_places != null && tr('свободно мест: {n}', { n: e.free_places })].filter(Boolean).join(' · ')}
              </p>
            )}
            {rows.filter(r => r.event_id === e.event_id).map(r => (
              <div key={r.player_id} role="group" aria-label={r.player_name} style={{ borderTop: '1px solid var(--ks-border)', paddingTop: 8, marginTop: 8 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b>{r.player_name}</b> · {num(r.price) > 0 ? gel(r.price) : tr('Бесплатно')}</span>
                  {r.state === 'joined' && <Pill tone="success">{tr('Записан(а)')}</Pill>}
                  {/* Свою отмену видно и после повторного открытия (Р6); отмену клубом объясняет blockText */}
                  {r.state === 'left' && <Pill>{tr('Запись отменена')}</Pill>}
                  {r.can_join && <button type="button" className="ks-btn sm" disabled={busy} onClick={() => void act(r, true)}>{tr('Записать')}</button>}
                  {r.can_leave && <button type="button" className="ks-btn secondary sm" disabled={busy} onClick={() => void act(r, false)}>{tr('Отменить запись')}</button>}
                </div>
                {blockText(r) && <p className="muted" style={{ margin: '4px 0 0' }}>{blockText(r)}</p>}
              </div>
            ))}
          </section>
        ))}
      {dialog}
    </main>
  );
}
