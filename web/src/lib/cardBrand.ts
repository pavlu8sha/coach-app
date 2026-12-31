import { useMemo } from 'react';
import { isOwnContentBot, useClubProfile } from './clubProfile';
import { KICKSTART_BRAND, clubBrand, type CardBrand } from './playerCard';

/** Подпись клуба на карточке игрока (#1236 Т4). null — паспорт еще грузится, рисовать рано: чужое название не ставим.
 *  Паспорта нет или он не загрузился — карточка без названия клуба. */
export function useCardBrand(): CardBrand | null {
  const s = useClubProfile();
  const own = s.status === 'ready' && isOwnContentBot(s.profile.botUsername);
  const title = s.status === 'ready' ? s.profile.shortTitle ?? s.profile.title : '';
  const loading = s.status === 'loading';
  return useMemo(() => (loading ? null : own ? KICKSTART_BRAND : clubBrand(title)), [loading, own, title]);
}
