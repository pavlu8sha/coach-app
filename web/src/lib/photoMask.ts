import { supabase } from './supabase';

// Контур игрока с сервера (0449). Отдельно от photoCut.ts: публичная страница карточки работает без клиента Supabase.
export type PhotoMask = { mask: string | null; rev: string | null };
/** Сервер без 0449: контуров нет, переключателя «Убрать фон» тоже. */
export const NO_MASK: PhotoMask = { mask: null, rev: null };

export async function readPhotoMask(playerId: string): Promise<PhotoMask | null> {
  const r = await supabase.rpc('player_photo_mask_get', { p: playerId });
  if (r.error) return r.error.code === 'PGRST202' ? NO_MASK : null;
  const d = (r.data ?? {}) as Partial<PhotoMask>;
  return { mask: typeof d.mask === 'string' && d.mask ? d.mask : null, rev: typeof d.rev === 'string' ? d.rev : null };
}
