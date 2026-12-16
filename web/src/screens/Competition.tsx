import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { tr, lang } from '../i18n';
import { useNav } from '../nav';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import './Competition.css';

type Info = {
  kind: string;
  name: string;
  start: string;
  end: string;
  time: string | null;
  until: string | null;
  place: string;
  terms: string;
  fee: number | null;
};
type Row = { player: string; answer: 'yes' | 'no' | null; rev: number; replied: string | null; sent: string };
type Entry = { id: string; state: string; info: Info };
type FamilyRow = Entry & Row & { name: string; editable: boolean; deadline: string };
type Player = {
  id: string;
  name: string;
  team: string | null;
  year: number | null;
  active: boolean;
  parents: { id: string; name: string; telegram: boolean }[];
};
type Invitation = Row & {
  active: boolean;
  reminded: string | null;
  delivery: { recipient: string; state: string; queued: string; sent: string | null; action: string }[];
};
type Event = Entry & { deadline: string; revision: number; tournament: string | null; rows: Invitation[] };
type Data = {
  events: Event[];
  people: Player[];
  stamp: string;
  tournaments: (Pick<Info, 'kind' | 'name' | 'start' | 'fee'> & { id: string; team: string })[];
};
type Family = { staff: boolean; rows: FamilyRow[] };
type Command = { op: string; body: Record<string, unknown>; request_id: string };
type Save = (op: string, body: Record<string, unknown>) => void;
const btn = 'ks-btn secondary';
const date = (v: string | null) =>
  v ? new Date(v).toLocaleString(lang(), { timeZone: 'Asia/Tbilisi', dateStyle: 'medium', timeStyle: 'short' }) : '—';
function labels() {
  return { yes: tr('Участвуем'), no: tr('Не участвуем'), pending: tr('Ждем ответа') };
}
function phases(): Record<string, string> {
  return { draft: tr('Черновик'), open: tr('Приглашения отправлены'), finished: tr('Завершено'), cancelled: tr('Отменено') };
}
const localDay = (day: string) =>
  new Date(day + 'T12:00:00Z').toLocaleDateString(lang(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Tbilisi',
  });
function Details({ info: x }: { info: Info }) {
  return (
    <>
      <h2>{x.name}</h2>
      <strong>
        {localDay(x.start)}
        {x.end !== x.start && ' — ' + localDay(x.end)} {x.time} · {x.place}
      </strong>
      <p>{x.terms}</p>
      <p>{x.fee == null ? tr('Стоимость уточняется') : x.fee + ' ₾'}</p>
    </>
  );
}
export default function Competition({ admin = false }: { admin?: boolean }) {
  const nav = useNav();
  const [staff, mode] = useState(admin),
    [data, set] = useState<Data | Family>(),
    [tick, reload] = useState(0),
    [failed, fail] = useState(false);
  const [busy, wait] = useState(false),
    [retry, error] = useState<Command>(),
    [msg, message] = useState('');
  const [id, open] = useState(''),
    [filter, filterBy] = useState('all');
  const { ask, dialog } = useConfirm();
  function refresh() {
    set(undefined);
    fail(false);
    error(undefined);
    message('');
    reload((n) => n + 1);
  }
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const r = await supabase.rpc('competition_api', { op: staff ? 'admin' : 'family' });
        if (r.error || !r.data) throw Error();
        if (live) set(r.data);
      } catch {
        if (live) fail(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [staff, tick]);
  async function send(cmd: Command) {
    if (busy) return;
    wait(true);
    try {
      const r = await supabase.rpc('competition_api', { ...cmd });
      if (r.error) {
        message(
          r.error.message === 'conflict'
            ? tr('Данные изменились. Обновите список и проверьте ответ.')
            : tr('Проверьте срок, условия, состав и права доступа.'),
        );
        error(cmd);
        return;
      }
      if (r.data !== true) throw Error();
      if (staff) open(String(cmd.body.id));
      refresh();
    } catch {
      message(tr('Сохранение не подтверждено. Повторите запрос.'));
      error(cmd);
    } finally {
      wait(false);
    }
  }
  const save: Save = (op, body) => void send({ op, body, request_id: crypto.randomUUID() });
  const back = () => {
    if (staff && id) {
      open('');
      filterBy('all');
      if (retry) refresh();
    } else if (staff && !admin) {
      mode(false);
      refresh();
    } else nav.back();
  };
  return (
    <main className="page competition">
      <BackNav managed onBack={back} />
      <h1>{tr('Приглашения')}</h1>
      {dialog}
      {failed ? (
        <section role="alert">
          {tr('Не удалось загрузить приглашения')}
          <button className={btn} onClick={refresh}>
            {tr('Повторить')}
          </button>
        </section>
      ) : !data ? (
        <p role="status">{tr('Загрузка…')}</p>
      ) : (
        <>
          {retry && (
            <section role="alert">
              {msg}
              <button className={btn} disabled={busy} onClick={() => send(retry)}>
                {tr('Повторить')}
              </button>
              <button className={btn} disabled={busy} onClick={refresh}>
                {tr('Обновить')}
              </button>
            </section>
          )}
          <fieldset disabled={busy || !!retry}>
            {'events' in data ? (
              id ? (
                <Editor
                  key={id}
                  data={data}
                  event={data.events.find((x) => x.id === id)}
                  save={save}
                  filter={filter}
                  filterBy={filterBy}
                />
              ) : (
                <>
                  <button className="ks-btn" onClick={() => open('new')}>
                    {tr('Новое приглашение')}
                  </button>
                  {data.events.map((e) => (
                    <button className={btn} key={e.id} onClick={() => open(e.id)}>
                      {e.info.name} · {e.info.start} · {phases()[e.state]}
                    </button>
                  ))}
                </>
              )
            ) : (
              <>
                {data.staff && (
                  <button
                    className={btn}
                    onClick={() => {
                      mode(true);
                      refresh();
                    }}
                  >
                    {tr('Управлять приглашениями')}
                  </button>
                )}
                {!data.rows.length && <p>{tr('Пока нет приглашений')}</p>}
                {data.rows.map((x) => (
                  <section key={x.id + x.player}>
                    <div className="comp-head">
                      <b>{x.name}</b>
                      <small>{phases()[x.state]}</small>
                    </div>
                    <Details info={x.info} />
                    <p>
                      {tr('Ответ до')} {date(x.deadline)} · {tr('Тбилиси')}
                    </p>
                    <p>
                      {tr('Отправлено')} {date(x.sent)}
                    </p>
                    <strong>
                      {labels()[x.answer ?? 'pending']} {x.answer && date(x.replied)}
                    </strong>
                    {x.editable ? (
                      (['yes', 'no'] as const).map((answer) => (
                        <button
                          key={answer}
                          className={answer === 'yes' ? 'ks-btn' : btn}
                          disabled={answer === x.answer}
                          onClick={async () => {
                            if (
                              await ask({
                                title: labels()[answer],
                                note: [
                                  x.name,
                                  x.info.name,
                                  x.info.fee == null ? tr('Стоимость уточняется') : x.info.fee + ' ₾',
                                ].join(' · '),
                                confirmLabel: tr('Подтвердить'),
                              })
                            )
                              save('answer', { id: x.id, player: x.player, rev: x.rev, answer });
                          }}
                        >
                          {labels()[answer]}
                        </button>
                      ))
                    ) : (
                      <p>{tr('Ответы закрыты')}</p>
                    )}
                  </section>
                ))}
              </>
            )}
          </fieldset>
        </>
      )}
    </main>
  );
}

function Editor({
  data,
  event: e,
  save,
  filter,
  filterBy,
}: {
  data: Data;
  event?: Event;
  save: Save;
  filter: string;
  filterBy: (v: string) => void;
}) {
  const { ask, dialog } = useConfirm();
  const [id] = useState(() => e?.id ?? crypto.randomUUID());
  const [info, update] = useState<Info>(
    e?.info ?? { name: '', kind: 'cup', start: '', end: '', place: '', terms: '', fee: null, time: null, until: null },
  );
  const [tid, link] = useState(e?.tournament ?? '');
  const [search, find] = useState(''),
    [reason, note] = useState(''),
    [preview, show] = useState(false);
  const rows = e?.rows.filter((x) => x.active) ?? [];
  const [ids, pick] = useState(rows.map((x) => x.player));
  const base = { id, revision: e?.revision ?? 0, stamp: data.stamp };
  const payload = { ...base, info, tournament: tid || null, players: ids, reason };
  const selected = data.people.filter((p) => ids.includes(p.id));
  const removed = rows.filter((x) => !ids.includes(x.player));
  const active = e?.state === 'open';
  const changed =
    active &&
    JSON.stringify({ ...e.info, name: null, until: null }) !== JSON.stringify({ ...info, name: null, until: null });
  const expired = !!e && Date.parse(e.deadline) <= Date.now();
  const closed = e && ['finished', 'cancelled'].includes(e.state);
  const person = (id: string) => data.people.find((p) => p.id === id);
  const contacts = (p?: Player) =>
    p?.parents.map((u) => (u.name || tr('Родитель')) + (u.telegram ? ' · Telegram' : '')).join(', ') || tr('Нет связи');
  const waiting = rows.filter(
    (r) =>
      !r.answer &&
      (!r.reminded || Date.parse(r.reminded) <= Date.now() - 86400000) &&
      person(r.player)?.parents.some((x) => x.telegram),
  );
  const categories: Record<string, string> = {
    cup: tr('Кубок'),
    championship: tr('Чемпионат'),
    festival: tr('Фестиваль'),
    other: tr('Другое'),
  };
  return (
    <>
      {dialog}
      {e && !preview && e.state !== 'draft' && (
        <section>
          <h2>{e.info.name}</h2>
          {phases()[e.state]}
          <div className="comp-options">
            {Object.entries({
              all: tr('Все'),
              ...labels(),
              missing: tr('Нет связи'),
              failed: tr('Ошибка доставки'),
              expired: tr('Срок истек'),
            }).map(([k, v]) => {
              const count = rows.filter((x) => matches(x, k)).length;
              return (
                <button key={k} className={filter === k ? 'ks-btn' : btn} onClick={() => filterBy(k)}>
                  {v} · {count}
                </button>
              );
            })}
          </div>
          {rows
            .filter((x) => matches(x, filter))
            .map((x) => (
              <details key={x.player}>
                <summary>
                  {person(x.player)?.name} · {labels()[x.answer ?? 'pending']} {x.answer && date(x.replied)}
                </summary>
                <p>
                  {contacts(person(x.player))} · {tr('Отправлено')} {e.state === 'draft' ? '—' : date(x.sent)}
                </p>
                <p>
                  {tr('Напоминание')} {date(x.reminded)}
                </p>
                {x.delivery.map((d, j) => (
                  <p key={j}>
                    {person(x.player)?.parents.find((p) => p.id === d.recipient)?.name ?? '—'} ·{' '}
                    {{
                      pending: tr('В очереди'),
                      sent: tr('Отправлено'),
                      failed: tr('Ошибка доставки'),
                      skipped: tr('Пропущено'),
                      archived: tr('Архив'),
                    }[d.state] ?? d.state}{' '}
                    · {date(d.queued)} → {date(d.sent)}
                  </p>
                ))}
              </details>
            ))}
          {active && !expired && waiting.length > 0 && (
            <button
              className={btn}
              onClick={async () => {
                if (
                  await ask({
                    title: tr('Напомнить о приглашении?'),
                    note: waiting.map((r) => person(r.player)?.name + ' · ' + contacts(person(r.player))).join(', '),
                    confirmLabel: tr('Отправить'),
                  })
                )
                  save('remind', { ...base, players: waiting.map((x) => x.player) });
              }}
            >
              {tr('Напомнить ожидающим')} · {waiting.length}
            </button>
          )}
        </section>
      )}
      {e && !preview && e.rows.some((x) => !x.active) && (
        <details>
          <summary>{tr('Отозванные приглашения')}</summary>
          {e.rows
            .filter((x) => !x.active)
            .map((x) => (
              <p key={x.player}>
                {person(x.player)?.name} · {labels()[x.answer ?? 'pending']} {date(x.replied)}
              </p>
            ))}
        </details>
      )}
      {closed ? (
        <Details info={info} />
      ) : preview ? (
        <section>
          <Details info={info} />
          <p>
            {tr('Ответ до')} {info.until?.replace('T', ' ') || localDay(info.start) + ' ' + (info.time || '00:00')} ·{' '}
            {tr('Тбилиси')}
          </p>
          <strong>
            {tr('Дети')} · {ids.length} / {tr('Получатели')} ·{' '}
            {new Set(selected.flatMap((p) => p.parents.map((u) => u.id))).size}
          </strong>
          {active && (
            <p>
              {tr('Новых приглашений')} · {selected.filter((p) => !rows.some((x) => x.player === p.id)).length}
            </p>
          )}
          {selected.map((p) => (
            <p key={p.id}>
              {p.name} — {contacts(p)}
            </p>
          ))}
          {removed.map((x) => (
            <p key={x.player}>
              {tr('Отзыв')} · {person(x.player)?.name} · {contacts(person(x.player))}
            </p>
          ))}
          {changed && (
            <>
              <p role="alert">{tr('Потребуется новый ответ от всех выбранных семей.')}</p>
              <details>
                <summary>{tr('Прежние условия')}</summary>
                <Details info={e.info} />
              </details>
            </>
          )}
          <button className="ks-btn" onClick={() => save('publish', payload)}>
            {tr('Отправить приглашения')}
          </button>
          <button className={btn} onClick={() => show(false)}>
            {tr('Изменить')}
          </button>
        </section>
      ) : (
        <>
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              show(true);
            }}
          >
            <label>
              {tr('Соревнование')}
              <select
                value={tid}
                disabled={!!e}
                onChange={(ev) => {
                  const v = ev.target.value;
                  link(v);
                  const x = data.tournaments.find((x) => x.id === v);
                  if (x)
                    update({ ...info, name: x.name, kind: x.kind, start: x.start || '', end: x.start || '', fee: x.fee });
                }}
              >
                <option value="">{tr('Отдельное приглашение')}</option>
                {data.tournaments.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} · {x.team} · {x.start}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr('Тип')}
              <select disabled={!!tid} value={info.kind} onChange={(ev) => update({ ...info, kind: ev.target.value })}>
                {Object.entries(categories).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            {(
              [
                ['name', tr('Название'), 'text'],
                ['start', tr('Первый день'), 'date'],
                ['end', tr('Последний день'), 'date'],
                ['time', tr('Сбор по Тбилиси'), 'time'],
                ['place', tr('Место'), 'text'],
                ['terms', tr('Условия участия'), 'text'],
                ['fee', tr('Стоимость, ₾'), 'number'],
                ['until', tr('Ответ до'), 'datetime-local'],
              ] as const
            ).map(([k, label, type]) => (
              <label key={k}>
                {label}
                <input
                  type={type}
                  min={k === 'fee' ? 0 : k === 'end' ? info.start : undefined}
                  step={k === 'fee' ? 0.01 : undefined}
                  required={['name', 'start', 'end', 'place', 'terms'].includes(k)}
                  value={info[k] ?? ''}
                  onChange={(ev) => {
                    const v = ev.target.value;
                    update({
                      ...info,
                      [k]: k === 'fee' ? (v === '' ? null : Number(v)) : v || null,
                      ...(k === 'start' && info.end < v ? { end: v } : {}),
                    });
                  }}
                />
              </label>
            ))}
            <label>
              {tr('Выбрано детей')} · {ids.length}
              <input
                type="search"
                placeholder={tr('Имя, команда или год')}
                value={search}
                onChange={(ev) => find(ev.target.value)}
              />
            </label>
            <div className="comp-list">
              {data.people
                .filter(
                  (p) =>
                    (p.active || ids.includes(p.id)) &&
                    [p.name, p.team, p.year].join(' ').toLowerCase().includes(search.toLowerCase()),
                )
                .map((p) => (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={ids.includes(p.id)}
                      onChange={(ev) => pick(ev.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id))}
                    />{' '}
                    {p.name} · {p.team} {p.year} · {contacts(p)}
                  </label>
                ))}
            </div>
            {e && (
              <label>
                {tr('Причина отзыва или отмены')}
                <input value={reason} required={active && removed.length > 0} onChange={(ev) => note(ev.target.value)} />
              </label>
            )}
            {!active && (
              <button
                type="button"
                className={btn}
                disabled={!info.name || !info.start || !info.end}
                onClick={() => save('draft', payload)}
              >
                {tr('Сохранить черновик')}
              </button>
            )}
            <button className="ks-btn" disabled={!ids.length && !active}>
              {tr('Проверить перед отправкой')}
            </button>
            {active && (
              <button
                type="button"
                className={btn}
                disabled={!reason.trim()}
                onClick={async () => {
                  if (
                    await ask({
                      title: tr('Отменить приглашения для всех?'),
                      note: e.info.name,
                      confirmLabel: tr('Подтвердить'),
                      danger: true,
                    })
                  )
                    save('cancel', { ...base, reason });
                }}
              >
                {tr('Отменить приглашения')}
              </button>
            )}
          </form>
        </>
      )}
    </>
  );
  function matches(x: Invitation, k: string) {
    if (k === 'expired') return expired && !x.answer;
    return (
      k === 'all' ||
      (k === 'missing'
        ? !person(x.player)?.parents.length
        : k === 'failed'
          ? x.delivery.some((d) => d.state === 'failed')
          : (x.answer ?? 'pending') === k)
    );
  }
}
