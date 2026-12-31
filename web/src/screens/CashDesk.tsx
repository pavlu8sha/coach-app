import { PAYMENT_METHODS } from '../lib/paymentMethods';
import { useEffect, useRef, useState } from 'react';
import { today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, SearchInput } from '../ui/components';
import type { Pl } from '../lib/cashDues';
import { findRemoteStudents, REMOTE_STATUS } from '../lib/remoteCash';
import { useNavState } from '../nav';
import { tr } from '../i18n';
import { PlayerDues } from './cash/PlayerDues';
import { CashDayList } from './cash/CashDayList';
import { useCashDayReport } from './cash/useCashDayReport';

export { PlayerDues } from './cash/PlayerDues';

// «Прием оплат»: найти игрока, увидеть все, что к оплате, и принять платеж одним шагом (миграции 0023, 0034–0037).
// Главному администратору поиск отдает и учеников подписки «Тренер онлайн» (0430): оплату им тоже принимают здесь.
// mainAdmin=false: локальный администратор. Скидку месяца, скидку (закрытие без оплаты) доп. посещения и смену способа оплаты база разрешает только главному администратору, поэтому этих действий у него нет.
export default function CashDesk({ mainAdmin = true }: { mainAdmin?: boolean } = {}) {
  // Выбранный игрок, поиск, день и способ оплаты возвращаются при смене вкладок. Введенные суммы (черновики) не сохраняются.
  const [q, setQ] = useNavState('cd.q', '');
  // Результат относится только к строке, по которой искали. Пока ждем debounce/ответ,
  // прежние строки не показываем и не выдаем ожидание или ошибку за пустой список.
  const [search, setSearch] = useState<{ q: string; rows: Pl[] | null; remoteFailed?: boolean } | null>(null);
  const noRemote = useRef(false); // функций 0430 в базе нет: пока экран открыт, больше не спрашиваем
  const [searchTry, setSearchTry] = useState(0);
  const query = q.trim();
  const currentSearch = query.length >= 2 && search?.q === q ? search : null;
  const found = currentSearch?.rows ?? [];
  const [player, setPlayer] = useNavState<Pl | null>('cd.player', null);
  const [day, setDay] = useNavState('cd.day', today());
  const [payMethod, setPayMethod] = useNavState('cd.method', '');
  useEffect(() => {
    if (query.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      // поиск через cash_find_players (0154): только игроки, у которых пользователь может принимать оплаты
      void (async () => {
        try {
          const [r, remote] = await Promise.all([supabase.rpc('cash_find_players', { q: query }), mainAdmin && !noRemote.current ? findRemoteStudents(query) : null]);
          if (remote?.missing) noRemote.current = true;
          if (!live) return;
          if (r.error) return setSearch({ q, rows: null });
          const rows = (r.data ?? []) as { id: string; full_name: string; group_id: string | null; external_id: string | null; birth_date: string | null; status: string; group_name: string | null }[];
          setSearch({ q, remoteFailed: remote?.failed, rows: [...rows.map(x => ({ id: x.id, full_name: x.full_name, group_id: x.group_id, external_id: x.external_id, birth_date: x.birth_date, status: x.status, groups: x.group_name ? { name: x.group_name } : null })), ...(remote?.rows ?? [])] });
        } catch {
          if (live) setSearch({ q, rows: null });
        }
      })();
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, query, searchTry, mainAdmin]);

  const { cashDay, cancelErr, dialog, refresh, retry, cancelPay, changeMethod } = useCashDayReport(day, player);
  const placeOf = (p: Pl) => p.status === REMOTE_STATUS ? tr('Тренер онлайн') : p.groups?.name ?? tr('без группы');
  return (
    <main className="page">
      <h1>{tr('Прием оплат')}</h1>
      {cancelErr && <p className="error" role="alert">{cancelErr}</p>}
      {player ? (
        <>
          <div className="ks-card">
            <div className="ks-line">
              <span style={{ minWidth: 0 }}><b style={{ overflowWrap: 'anywhere' }}>{player.full_name}</b><br /><span className="muted">{[player.external_id, placeOf(player), player.birth_date ? tr('{x} г.', { x: player.birth_date.slice(0, 4) }) : null].filter(Boolean).join(' · ')}</span></span>
              <button type="button" className="ks-btn secondary sm" onClick={() => { setPlayer(null); refresh(); }}>{tr('Сменить')}</button>
            </div>
          </div>
          <p className="ks-label">{tr('Способ оплаты')}</p>
          <div className="two" role="group" aria-label={tr('Способ оплаты')}>
            {PAYMENT_METHODS.map(m => (
              <button type="button" key={m} className={payMethod === m ? 'ks-btn' : 'ks-btn secondary'} aria-pressed={payMethod === m} onClick={() => setPayMethod(m)}>{tr(m)}</button>
            ))}
          </div>
          <PlayerDues embedded jumps player={player} sharedMethod={payMethod} discounts={mainAdmin} />
        </>
      ) : (
        <>
          <SearchInput label={tr('Игрок (введите ФИ и выберите из списка)')} placeholder={tr('Фамилия или имя (от 2 букв)')} value={q} onChange={value => { setSearch(null); setQ(value); }} suggestions={found.map(f => f.full_name)} />
          {query.length >= 2 && !currentSearch && <p className="muted" role="status">{tr('Поиск…')}</p>}
          {currentSearch?.rows === null && (
            <div role="alert" className="ks-card">
              <p className="ks-error">{tr('Не удалось выполнить поиск')}</p>
              <button type="button" className="ks-btn secondary" onClick={() => { setSearch(null); setSearchTry(n => n + 1); }}>{tr('Повторить поиск')}</button>
            </div>
          )}
          {currentSearch?.rows && currentSearch.remoteFailed && (
            <div role="alert" className="ks-card">
              <p className="ks-error">{tr('Ученики «Тренер онлайн» не загрузились. Их может не быть в списке.')}</p>
              <button type="button" className="ks-btn secondary" onClick={() => { setSearch(null); setSearchTry(n => n + 1); }}>{tr('Повторить поиск')}</button>
            </div>
          )}
          {currentSearch?.rows?.length === 0 && !currentSearch.remoteFailed && <EmptyState icon="search" title={tr('Никого не найдено')} text={tr('Проверьте написание.')} />}
          {found.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} sub={[placeOf(p)]} onClick={() => setPlayer(p)} />)}
        </>
      )}
      <CashDayList day={day} onDayChange={setDay} cashDay={cashDay} retry={retry} cancelPay={cancelPay} changeMethod={mainAdmin ? changeMethod : undefined} />
      {dialog}
      <p className="ks-muted" style={{ fontSize: 13 }}>{mainAdmin
        ? tr('В списке оплаты за день: абонементы, сборы, экипировка и занятия. Через «⋯» можно изменить способ оплаты, а оплату абонемента еще и отменить. Остальные оплаты отменяются в своих разделах.')
        : tr('В списке оплаты за день: абонементы, сборы, экипировка и занятия. Оплату абонемента можно отменить через «⋯»; остальные оплаты отменяются в своих разделах.')}</p>
    </main>
  );
}
