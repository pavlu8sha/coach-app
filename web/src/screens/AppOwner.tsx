import { useCallback, useEffect, useState } from 'react';
import { tr, trn } from '../i18n';
import { supabase } from '../lib/supabase';
import { tgApp } from '../lib/telegram';
import { genericKnown, userError } from '../lib/userError';
import { EmptyState, Segmented } from '../ui/components';
import { Failure, Loading } from './Message';
import NewClubs from './NewClubs';

// Админка владельца приложения в общем боте (0450). Условия: docs/APP_OWNER_ADMIN_ACCEPTANCE.md. Право проверяет сервер.
export interface AppClub {
  id: string; title: string; created_on: string; players: number; groups: number; last_training: string | null;
  owners: { name: string | null; username: string | null }[];
}
const day = (d: string) => d.split('-').reverse().join('.');

function Clubs() {
  const [list, setList] = useState<AppClub[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(async () => {
    setFailed(null);
    try {
      const r = await supabase.rpc('app_clubs');
      if (r.error || !Array.isArray(r.data)) return setFailed(userError(r.error ?? 'bad answer', genericKnown));
      setList(r.data as AppClub[]);
    } catch (e) {
      setFailed(userError(e, genericKnown));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (failed) return <Failure title={tr('Не удалось загрузить клубы')} text={failed} onRetry={() => void load()} />;
  if (!list) return <Loading title={tr('Клубы')} card />;
  return (
    <main className="page">
      <h1>{tr('Клубы')}</h1>
      {list.length === 0 && <EmptyState icon="users" title={tr('Клубов пока нет')} text={tr('Создайте ссылку на вкладке «Приглашения».')} />}
      {list.map(c => (
        <article className="ks-card" key={c.id}>
          <b style={{ overflowWrap: 'anywhere' }}>{c.title}</b>
          <div className="ks-muted">{c.players} {trn(c.players, ['игрок', 'игрока', 'игроков'], ['player', 'players'], 'მოთამაშე')} · {c.groups} {trn(c.groups, ['группа', 'группы', 'групп'], ['group', 'groups'], 'ჯგუფი')}</div>
          <div className="ks-muted">{c.last_training ? tr('Последняя тренировка с отметками: {d}', { d: day(c.last_training) }) : tr('Тренировок с отметками еще нет')}</div>
          <div className="ks-muted">{tr('Клуб создан {d}', { d: day(c.created_on) })}</div>
          {c.owners.length === 0 && <div className="ks-muted">{tr('Владелец не назначен')}</div>}
          {c.owners.map((o, i) => {
            const name = o.name ?? tr('Без имени');
            const url = o.username ? `https://t.me/${encodeURIComponent(o.username)}` : null;
            return (
              <div key={i} style={{ marginTop: 10 }}>
                <div style={{ overflowWrap: 'anywhere' }}>{tr('Владелец: {x}', { x: name })}</div>
                {url && (
                  <a className="ks-btn secondary sm" style={{ marginTop: 6, textDecoration: 'none' }} href={url} target="_blank" rel="noreferrer noopener" aria-label={tr('Написать в Telegram: {x}', { x: name })}
                    onClick={e => { const app = tgApp(); if (app?.openTelegramLink) { e.preventDefault(); app.openTelegramLink(url); } }}>{tr('Написать в Telegram')}</a>
                )}
              </div>
            );
          })}
        </article>
      ))}
    </main>
  );
}

export default function AppOwner() {
  const [tab, setTab] = useState<'clubs' | 'invites'>('clubs');
  const [invites, setInvites] = useState(false); // вкладка остается в памяти: созданная ссылка показывается один раз
  return (
    <>
      <div style={{ padding: '12px 16px 0' }}>
        <Segmented mode="filter" label={tr('Разделы')} value={tab} onChange={v => { setTab(v); if (v === 'invites') setInvites(true); }} items={[{ value: 'clubs', label: tr('Клубы') }, { value: 'invites', label: tr('Приглашения') }]} />
      </div>
      {tab === 'clubs' && <Clubs />}
      {invites && <div hidden={tab !== 'invites'}><NewClubs /></div>}
    </>
  );
}
