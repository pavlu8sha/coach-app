import { supabase } from './supabase';

// Same server-side club resolution for the editor and the write guard.
export async function settingsClub() {
  try {
    const { data, error } = await supabase.rpc('club_event_current_club');
    return { id: data as string | null, error };
  } catch (error) {
    return { id: null, error };
  }
}

// SQL NULL removes an override. Empty text is a valid equipment requirement.
export async function writeSetting(club: string, key: string, scope: string, value: string | null) {
  try {
    const { error } = await supabase.rpc('club_setting_write', {
      expected_club: club, setting_key: key, setting_scope: scope, setting_value: value,
    });
    return { error };
  } catch (error) {
    return { error };
  }
}
