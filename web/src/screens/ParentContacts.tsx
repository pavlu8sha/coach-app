import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { tgApp } from '../lib/telegram';

type Parent = { player_id: string; parent_name: string | null; telegram_id: number };

/** Высота карточки одного родителя: место занято с первого кадра, блок под ней не прыгает. */
const LOADING_HEIGHT = 136;

/** Родители игрока и переход в чат Telegram. Кого и когда показывать, решает база (group_parents: своя группа и согласие). */
export default function ParentContacts({ gid, playerId }: { gid: string; playerId: string }) {
  const key = gid + ':' + playerId;
  const [loaded, setLoaded] = useState<{ key: string; parents: Parent[] | 'na' } | null>(null);
  const [nicks, setNicks] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    void (async () => {
      const r = await supabase.rpc('group_parents', { g: gid });
      if (!active) return;
      if (r.error) return setLoaded({ key, parents: 'na' }); // функции нет или нет прав: контакты просто не показываем
      const parents = ((r.data ?? []) as Parent[]).filter(x => x.player_id === playerId);
      if (parents.length) {
        // ники для ссылки на чат: любая ошибка (функции еще нет в базе, сеть) = ников нет, список родителей остается.
        // Карточка показывается сразу с кнопкой: иначе «Ника нет» мелькает и двигает экран под ней.
        const u = await Promise.resolve(supabase.rpc('group_parent_usernames', { g: gid })).catch(() => null);
        if (!active) return;
        const rows = u && !u.error && Array.isArray(u.data) ? (u.data as { telegram_id: number; username: string | null }[]) : [];
        setNicks(Object.fromEntries(rows.filter(x => x.username).map(x => [String(x.telegram_id), x.username as string])));
      }
      setLoaded({ key, parents });
    })().catch(() => { if (active) setLoaded(old => old?.key === key ? old : { key, parents: 'na' }); });
    return () => { active = false; };
  }, [gid, playerId, key]);

  const parents = loaded?.key === key ? loaded.parents : null;
  return (
    <>
      <h2 className="ks-sub">{tr('Родители')}</h2>
      {parents === null ? (
        <div className="ks-card" style={{ minHeight: LOADING_HEIGHT }}><p className="muted" style={{ margin: 0 }}>{tr('Загрузка…')}</p></div>
      ) : parents === 'na' ? (
        <p className="muted">{tr('Контакты недоступны.')}</p>
      ) : parents.length === 0 ? (
        <p className="muted">{tr('Контактов нет: родитель не привязан или не дал согласие на показ контакта тренеру.')}</p>
      ) : (
        parents.map(p => {
          const nick = nicks[String(p.telegram_id)];
          const url = `https://t.me/${nick}`;
          return (
            <div className="ks-card" key={p.telegram_id}>
              <b style={{ overflowWrap: 'anywhere' }}>{p.parent_name ?? tr('Без имени')}</b>
              <div className="ks-muted">Telegram ID {p.telegram_id}</div>
              <div style={{ height: 8 }} />
              {nick ? (
                <a className="ks-btn secondary" style={{ textDecoration: 'none' }} href={url} target="_blank" rel="noreferrer noopener"
                  onClick={e => { const app = tgApp(); if (app?.openTelegramLink) { e.preventDefault(); app.openTelegramLink(url); } }}>{tr('Написать в Telegram')}</a>
              ) : (
                <p className="muted note" style={{ margin: 0 }}>{tr('Ника в Telegram нет. Напишите через администратора клуба.')}</p>
              )}
            </div>
          );
        })
      )}
    </>
  );
}
