import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import type { SectionId } from '../lib/adminMenu';
import { useClub, useClubContent } from '../lib/clubProfile';
import { supabase } from '../lib/supabase';
import { dirtyGuard, useNavStore } from '../nav';
import { ListRow, Pill } from '../ui/components';

// «С чего начать» (НК3, docs/NEW_CLUB_FIXES_ACCEPTANCE.md): подсказка администратору нового клуба над «Отметками».
// Только подсказка: права проверяют сами разделы, при ошибке загрузки карточки нет. Клуб Kickstart ее не видит.
type Done = Record<'groups' | 'prices' | 'players' | 'coaches' | 'schedule', boolean>;
const TABLES = { groups: 'groups', prices: 'prices', players: 'players', schedule: 'weekly_schedule' } as const;

const hiddenKey = (club: string) => `ks_first_steps_done:${club}`;
const isHidden = (club: string) => { try { return localStorage.getItem(hiddenKey(club)) === '1'; } catch { return false; } };
const hide = (club: string) => { try { localStorage.setItem(hiddenKey(club), '1'); } catch { /* хранилище закрыто: карточка вернется */ } };

async function load(): Promise<Done | null> {
  try {
    const names = Object.keys(TABLES) as (keyof typeof TABLES)[];
    const [coaches, ...rows] = await Promise.all([
      supabase.rpc('trainer_list', { p_include_inactive: false }),
      ...names.map(n => supabase.from(TABLES[n]).select('id').limit(1)),
    ]);
    if (coaches.error || rows.some(r => r.error)) return null;
    const done = Object.fromEntries(names.map((n, i) => [n, (rows[i].data ?? []).length > 0]));
    return { ...done, coaches: ((coaches.data as { trainers?: unknown[] } | null)?.trainers ?? []).length > 0 } as Done;
  } catch {
    return null;
  }
}

export default function FirstSteps() {
  const club = useClub();
  const other = useClubContent() === 'other';
  const id = other && club ? club.clubId : null;
  return id && !isHidden(id) ? <Steps key={id} clubId={id} contact={Boolean(club?.adminChatUrl)} /> : null;
}

function Steps({ clubId, contact }: { clubId: string; contact: boolean }) {
  const store = useNavStore();
  const [done, setDone] = useState<Done | null>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let live = true;
    void load().then(d => {
      if (!live) return;
      if (!d) return setGone(true);
      if (contact && Object.values(d).every(Boolean)) { hide(clubId); return setGone(true); }
      setDone(d);
    });
    return () => { live = false; };
  }, [clubId, contact]);
  if (gone) return null;

  const open = (section: SectionId) => dirtyGuard.leave(() => {
    store.backToRoot('more');
    store.push('more', { screen: 'section', params: { id: section } });
    store.selectRoot('more');
  });
  const steps: { title: string; sub: string; section: SectionId; ok?: boolean }[] = [
    { title: tr('Создайте группы'), sub: tr('Название и площадка'), section: 'groups', ok: done?.groups },
    { title: tr('Укажите контакт клуба'), sub: tr('«Чат администратора»: его увидят родители, в том числе в политике'), section: 'club', ok: contact },
    { title: tr('Задайте цены'), sub: tr('Абонемент на месяц по группам'), section: 'prices', ok: done?.prices },
    { title: tr('Добавьте игроков'), sub: tr('По одному или списком из таблицы'), section: 'players', ok: done?.players },
    { title: tr('Добавьте тренеров'), sub: tr('Если тренируете сами, создайте карточку себе'), section: 'coaches', ok: done?.coaches },
    { title: tr('Составьте расписание'), sub: tr('После этого здесь появятся тренировки'), section: 'schedule', ok: done?.schedule },
    { title: tr('Пригласите тренеров и родителей'), sub: tr('Ссылка-приглашение в «Настройках клуба»'), section: 'club' },
  ];
  // строки стоят на месте с первого кадра, отметки «Готово» приходят после ответа
  return (
    <section className="ks-card" aria-labelledby="first-steps-title" aria-busy={!done} style={{ marginBottom: 12 }}>
      <div className="ks-line pin-end">
        <h2 id="first-steps-title" className="ks-section-title" style={{ margin: 0 }}>{tr('С чего начать')}</h2>
        <button type="button" className="link-btn" onClick={() => { hide(clubId); setGone(true); }}>{tr('Скрыть')}</button>
      </div>
      <div style={{ marginTop: 10 }}>
        {steps.map(s => <ListRow key={s.title} title={s.title} sub={[s.sub]} end={s.ok ? <Pill tone="success">{tr('Готово')}</Pill> : undefined} onClick={() => open(s.section)} />)}
      </div>
    </section>
  );
}
