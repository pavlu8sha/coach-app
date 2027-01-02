import { tr } from '../i18n';

/** Имя плательщика в кассе: у гостя сбора (#1325, нет карточки игрока) с пометкой «(гость)». База без 0491 признак guest не присылает. */
export const payerName = (x: { player_name: string | null; guest?: boolean | null }, fallback: string = tr('Игрок')): string =>
  x.player_name ? (x.guest ? tr('{guest_name} (гость)', { guest_name: x.player_name }) : x.player_name) : fallback;
