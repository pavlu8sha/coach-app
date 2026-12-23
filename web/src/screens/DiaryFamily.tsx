import { useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { diaryRequest, useDiaryAuthorization } from '../lib/diaryAuthorization';
import { DiaryBack, DiaryDays, shortDate, useDiary, useDiaryScope } from '../lib/useDiary';
import { SwitchRow } from '../ui/components';
import { tr } from '../i18n';
import './CampDiary.css';

type Choice = { id: string; name: string; notify: boolean };
type Result = {
  name: string;
  unit: string | null;
  room: boolean;
  winner: boolean;
  start: string;
  end: string;
  value: number | null;
  days: { day: string; value: number | null }[] | null;
  qualified: boolean;
};
type Family = { started: boolean; version: number; children: (Choice & { guest: boolean; results: Result[] | null })[] };

function Consent({ item, reload, isCurrent, actor }: { item: Choice; reload: () => void; isCurrent: () => boolean; actor: string }) {
  const [busy, wait] = useState(false),
    [failed, fail] = useState(false);
  const lock = useRef(false);
  const generation = useMemo(() => ({}), [item.id]);
  const authorization = useDiaryAuthorization(actor, generation, isCurrent);
  const toggle = async () => {
    if (lock.current || !authorization.current()) return;
    lock.current = true;
    wait(true);
    try {
      const pinned = await authorization.start();
      const r = await diaryRequest(pinned, () => supabase.rpc('camp_diary_consent', { pid: item.id, enabled: !item.notify }));
      if (!authorization.current()) return;
      if (r.error?.code === '42501') { reload(); return; }
      if (r.error) throw Error();
      reload();
    } catch {
      if (authorization.current()) fail(true);
    } finally {
      lock.current = false;
      wait(false);
    }
  };
  return (
    <>
      <SwitchRow id={'cd-n-' + item.id} label={tr('Получать итоги сборов в Telegram')} checked={item.notify} disabled={busy} onChange={() => void toggle()} />
      {failed && <span role="alert">{tr('Не удалось сохранить. Повторите.')}</span>}
    </>
  );
}
export function DiaryFamily(props: { cid: string; participant?: string }) {
  const scope = useDiaryScope();
  return <DiaryFamilyPage key={JSON.stringify([scope, props.cid, props.participant])} {...props} />;
}
function DiaryFamilyPage({ cid, participant }: { cid: string; participant?: string }) {
  const { data: b, status, failed, reload, isCurrent, actor } = useDiary<Family>('camp_diary_family', cid);
  const [id, pick] = useState('');
  const children = b?.children.filter(x => !participant || x.id === participant) ?? [];
  const child = children.find(x => x.id === id) ?? children[0];
  return (
    <main className="page diary">
      <DiaryBack />
      <h1>{tr('Дневник сборов')}</h1>
      {!b ? (
        status
      ) : !child ? (
        <p>{tr('Нет доступа к дневнику')}</p>
      ) : (
        <>
          {failed && status}
          <div className="cd-hero">
            <small>{b.version ? tr('Утвержденные итоги') + ' · ' + b.version : tr('Итоги еще не опубликованы')}</small>
            <h2>{child.name}</h2>
          </div>
          {children.length > 1 && (
            <div className="cd-chips" role="group" aria-label={tr('Ребенок')}>
              {children.map(x => <button key={x.id} type="button" aria-pressed={child.id === x.id} onClick={() => pick(x.id)}>{x.name}</button>)}
            </div>
          )}
          {child.guest && <Consent key={child.id} item={child} reload={reload} isCurrent={isCurrent} actor={actor} />}
          {!b.version ? <p>{tr('Тренеры ведут дневник во время сбора. Оценки и награды появятся здесь, когда клуб опубликует итоги.')}</p>
            : !child.results?.length ? <p>{tr('Пока нет отметок')}</p>
            : <Results key={child.id} results={child.results} />}
        </>
      )}
    </main>
  );
}

function Results({ results }: { results: Result[] }) {
  const wins = results.filter(x => x.winner && (x.value ?? 0) > 0);
  const scores = results.filter(x => !x.winner);
  // Номинация встречается дважды, если ребенок перешел в другую группу или комнату: тогда подписываем период.
  const label = (x: Result) => [x.unit && (x.room || results.some(y => y !== x && y.name === x.name)) ? x.unit : '',
    results.some(y => y !== x && y.name === x.name) ? shortDate(x.start) + ' — ' + shortDate(x.end) : ''].filter(Boolean).join(' · ');
  const days = [...new Set(results.flatMap(x => (x.days ?? []).map(d => d.day)))].sort();
  const got = (day: string) => results.flatMap(x => (x.days ?? []).filter(d => d.day === day && d.value != null && d.value > 0).map(d => ({ x, value: d.value as number })));
  const [picked, pick] = useState('');
  const day = picked || days.filter(d => got(d).length > 0).at(-1) || days.at(-1) || '';
  return (
    <>
      {wins.length > 0 && (
        <>
          <h2>{tr('Награды')}</h2>
          <div className="cd-awards">
            {wins.map((x, i) => (
              <section key={i}>
                <span aria-hidden="true">🏆</span>
                <strong>{tr(x.name)}</strong>
                <small>{[...(x.days ?? []).filter(d => d.value).map(d => shortDate(d.day))].join(', ')}</small>
                {label(x) && <small>{label(x)}</small>}
              </section>
            ))}
          </div>
        </>
      )}
      {scores.length > 0 && (
        <>
          <h2>{tr('Оценки за сбор')}</h2>
          <ul className="cd-list">
            {scores.map((x, i) => (
              <li key={i} className="cd-result">
                <span className="cd-name">{tr(x.name)}{label(x) && <small>{label(x)}</small>}
                  {x.value != null && !x.qualified && <small>{tr('Недостаточно оценок для зачета')}</small>}</span>
                {x.value == null ? <span className="cd-off">{tr('Без оценки')}</span> : <strong>{x.value.toFixed(1)}</strong>}
                {x.value != null && <progress value={x.value} max={5} aria-hidden="true" />}
              </li>
            ))}
          </ul>
        </>
      )}
      {days.length > 0 && (
        <>
          <h2>{tr('По дням')}</h2>
          <DiaryDays days={days} value={day} onPick={pick} />
          {got(day).length === 0 ? <p>{tr('В этот день отметок нет')}</p> : (
            <ul className="cd-list">
              {got(day).map(({ x, value }, i) => (
                <li key={i} className="cd-row"><span className="cd-name">{tr(x.name)}</span><strong>{x.winner ? tr('Победа') : Number.isInteger(value) ? value : value.toFixed(1)}</strong></li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
