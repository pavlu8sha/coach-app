import type { CardInput } from './playerCard';

// Same minimal projection that the existing personal profile/card uses.
export const CARD_PLAYER_SELECT = 'id, full_name, birth_date, groups(name), player_profiles(first_name, last_name, primary_position, jersey_number, jersey_team, jersey_season_start)';
export interface CardProfile {
  first_name: string | null; last_name: string | null; primary_position: string | null;
  jersey_number: number | null; jersey_team: string | null; jersey_season_start: string | null;
}
export interface CardPlayer {
  id: string; full_name: string; birth_date: string | null; groups: { name: string } | null; player_profiles: CardProfile | null;
}
export function playerCardInput(player: CardPlayer): CardInput {
  const p = player.player_profiles;
  return {
    fullName: player.full_name, firstName: p?.first_name ?? null, lastName: p?.last_name ?? null, birthDate: player.birth_date ?? null,
    groupName: player.groups?.name ?? null, position: p?.primary_position ?? null, jerseyNumber: p?.jersey_number ?? null,
    jerseyTeam: p?.jersey_team ?? null, jerseySeasonStart: p?.jersey_season_start ?? null,
  };
}
