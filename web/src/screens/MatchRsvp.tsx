import { useEffect, useState } from 'react';
import { MATCH_DURATION_DEFAULT } from '../lib/clubSettings';
import { supabase } from '../lib/supabase';
import { feeText, fmtWhen, linkLabel, responseText, rsvpError, splitLinks, type MyRsvp, type RsvpResponse } from '../lib/matchRsvp';
import { Pill } from '../ui/components';
import { tr } from '../i18n';

/** Текст с кликабельными ссылками (откроются в браузере телефона) */
function LinkText({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((p, i) => (p.href
        ? <a key={i} href={p.href} target="_blank" rel="noreferrer noopener" style={{ fontWeight: 600 }}>{linkLabel(p.href)}</a>
        : <span key={i}>{p.text}</span>))}
    </>
  );
}
const LABEL = { fontSize: 11, letterSpacing: '0.06em', textTransform: 'uppercase' as const, margin: '10px 0 2px' };

const KIND: Record<string, string> = { game: tr('Матч чемпионата'), friendly: tr('Товарищеский матч') };
// игра турнира называется по виду турнира: у кубка «Матч кубка», а не «Матч чемпионата»
const TOUR_KIND: Record<string, string> = { championship: tr('Матч чемпионата'), festival: tr('Матч фестиваля'), cup: tr('Матч кубка') };
/** Длительность матча, если ее не передали: 90 минут, как значение настройки по умолчанию */
const defaultDuration = () => MATCH_DURATION_DEFAULT;

/**
 * Подтверждение участия для родителя: матчи, на которые приглашены его дети. Только свои дети; других игроков, ответов
 * других семей и статистики здесь нет (база их не отдает). Ответ один на ребенка и общий для обоих родителей.
 * «Предстоящие» — опубликованные и еще не начавшиеся, «Прошедшие» — начавшиеся без счета и отмененные.
 */
export default function RsvpSection({ rows, part, onChanged, scored = new Set(), durationMin = defaultDuration }: { rows: MyRsvp[]; part: 'upcoming' | 'past'; onChanged: () => void; scored?: Set<string>; durationMin?: (team: string) => number }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = Date.now();
  /** Статус начавшегося матча без счета: пока не истекла длительность матча команды (настройка клуба) — «Идет», иначе «не внесен» */
  const pastStatus = (m: MyRsvp) => {
    return now - new Date(m.starts_at).getTime() < durationMin(m.team) * 60_000 ? tr('Идет') : tr('Прошел, результат не внесен');
  };
  const upcoming = (r: MyRsvp) => r.lifecycle_status === 'published' && new Date(r.starts_at).getTime() > now;
  // матч со счетом показывается в «Результатах» общего списка, а не здесь (отмененный остается)
  const inResults = (r: MyRsvp) => r.lifecycle_status !== 'cancelled' && scored.has(r.match_id);
  const mine = rows.filter(r => !inResults(r) && (part === 'upcoming' ? upcoming(r) : !upcoming(r)));
  const matches = [...new Set(mine.map(r => r.match_id))];
  const [tourKinds, setTourKinds] = useState<Map<string, string>>(new Map());
  const idsKey = matches.join(',');
  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.rpc('match_tournaments', { p_match_ids: idsKey.split(',') });
      if (cancelled || error) return; // при ошибке остается прежняя подпись по виду матча
      const m = new Map<string, string>();
      for (const t of (data ?? []) as { match_id: string; tournament_kind: string | null }[]) {
        const l = TOUR_KIND[t.tournament_kind ?? ''];
        if (l) m.set(t.match_id, l);
      }
      setTourKinds(m);
    })();
    return () => { cancelled = true; };
  }, [idsKey]);
  if (!matches.length) return null;

  const answer = async (r: MyRsvp, v: RsvpResponse) => {
    setBusy(`${r.match_id}|${r.player_id}`);
    setError(null);
    const res = await supabase.rpc('match_rsvp_answer', { m: r.match_id, p_player: r.player_id, p_response: v });
    setBusy(null);
    if (res.error) setError(rsvpError(res.error.message));
    onChanged();
  };

  const dir = part === 'upcoming' ? 1 : -1; // ближайшие сверху, прошедшие — свежие сверху
  const sorted = matches.map(id => mine.filter(r => r.match_id === id)).sort((a, b) => dir * (a[0].starts_at < b[0].starts_at ? -1 : a[0].starts_at > b[0].starts_at ? 1 : 0));
  return (
    <section aria-label={part === 'upcoming' ? tr('Подтверждение участия') : tr('Прошедшие матчи')}>
      <h2 className="ks-sub">{part === 'upcoming' ? tr('Подтвердите участие') : tr('Отмененные и начавшиеся')}</h2>
      {error && <p role="alert" className="muted" style={{ color: 'var(--ks-danger-strong)' }}>{error}</p>}
      {sorted.map(kids => {
        const m = kids[0];
        const cancelled = m.lifecycle_status === 'cancelled';
        return (
          <div className="ks-card" key={m.match_id} aria-label={tr('Матч {x}', { x: m.opponent ?? '' }).trim()}>
            <div className="ks-line">
              <b>{m.opponent ?? tr('Соперник уточняется')}</b>
              {cancelled ? <Pill tone="danger">{tr('Отменен')}</Pill> : m.rescheduled ? <Pill tone="warning">{tr('Перенесен')}</Pill> : <Pill tone="primary">{part === 'upcoming' ? tr('Предстоит') : pastStatus(m)}</Pill>}
            </div>
            <p style={{ margin: '6px 0 0', fontSize: '1.05rem', fontWeight: 700 }}>{fmtWhen(m.starts_at)}</p>
            <p className="muted" style={{ margin: '2px 0 0' }}>{m.team}{m.kind ? ` · ${(m.kind === 'game' && tourKinds.get(m.match_id)) || (KIND[m.kind] ?? '')}` : ''}</p>
            {(m.venue || m.address) && (
              <>
                <p className="muted" style={LABEL}>{tr('Где играем')}</p>
                <p style={{ margin: 0 }}>{m.venue && <b>{m.venue}</b>}{m.venue && m.address ? ' · ' : ''}{m.address && <LinkText text={m.address} />}</p>
              </>
            )}
            {m.notes && (
              <>
                <p className="muted" style={LABEL}>{tr('От тренера')}</p>
                <p style={{ margin: 0 }}><LinkText text={m.notes} /></p>
              </>
            )}
            {!cancelled && m.fee != null && m.fee > 0 && <p style={{ margin: '8px 0 0' }}>{tr('Взнос за матч: {x}', { x: feeText(m.fee) })}</p>}
            {kids.map(r => {
              const key = `${r.match_id}|${r.player_id}`;
              return (
                <div key={key} role="group" aria-label={r.player_name} style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--ks-border)' }}>
                  <div className="ks-line"><b>{r.player_name}</b><span className="muted">{cancelled ? tr('Матч отменен') : responseText(r.response)}</span></div>
                  {r.responded_by_name && r.response && <p className="muted" style={{ margin: '2px 0' }}>{tr('Ответил(а): {name}', { name: r.responded_by_name })}</p>}
                  {!cancelled && r.can_answer && (
                    <div className="ks-btns">
                      {(['yes', 'no'] as const).map(v => (
                        <button key={v} type="button" className={`ks-btn sm${r.response === v ? '' : ' secondary'}`} aria-pressed={r.response === v} disabled={busy === key}
                          aria-label={tr('{player_name}: {x}', { player_name: r.player_name, x: v === 'yes' ? tr('Будет') : tr('Не будет') })} onClick={() => void answer(r, v)}>
                          {v === 'yes' ? tr('Будет') : tr('Не будет')}
                        </button>
                      ))}
                    </div>
                  )}
                  {!cancelled && !r.can_answer && <p className="muted" style={{ margin: '2px 0' }}>{tr('Прием ответов закрыт')}</p>}
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
