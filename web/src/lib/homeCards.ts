import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { loadCardOpts, type CardInput } from './playerCard';
import { cutPhoto } from './photoCut';
import { readPhotoMask } from './photoMask';
import { CARD_PLAYER_SELECT, playerCardInput, type CardPlayer } from './playerCardInput';

export type HomeCardData = { input: CardInput; photo: string | null; /** игрок без фона (адрес PNG), если родитель включил «Убрать фон» */ cut?: string | null; photoReady: boolean };
type Load = { key: string; reload: number; cards: Record<string, HomeCardData> };

// Card fields and photos are optional home decorations: a slow request must
// not leave the placeholder up forever or block access to the linked profile.
const CARD_READ_TIMEOUT_MS = 3000;
async function cardRead<T>(query: PromiseLike<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([Promise.resolve(query), new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), CARD_READ_TIMEOUT_MS);
    })]);
  } finally { clearTimeout(timer); }
}

// The caller supplies only its already loaded linked children. One modest profile
// projection for the list; one existing photo read per confirmed, photo-enabled card.
// The data belongs to the mounted home only, never a persistent/global photo cache.
export function useHomeCards(ids: string[], reload: number) {
  const key = JSON.stringify([...new Set(ids.filter(Boolean))].sort());
  const [load, setLoad] = useState<Load | null>(null);
  const photoOverrides = useRef(new Set<string>());
  useEffect(() => {
    let live = true;
    const selected = JSON.parse(key) as string[];
    const selectedSet = new Set(selected);
    photoOverrides.current = new Set();
    setLoad(null);
    if (!selected.length) return;
    void (async () => {
      try {
        const r = await cardRead(supabase.from('players').select(CARD_PLAYER_SELECT).in('id', selected));
        if (!live) return;
        if (!r || r.error || !Array.isArray(r.data)) { setLoad({ key, reload, cards: {} }); return; }
        const cards: Record<string, HomeCardData> = {};
        for (const row of r.data as unknown as CardPlayer[]) {
          if (!selectedSet.has(row.id) || typeof row.full_name !== 'string') continue;
          cards[row.id] = { input: playerCardInput(row), photo: null, photoReady: !loadCardOpts(row.id).photo };
        }
        setLoad({ key, reload, cards });
        await Promise.all(Object.keys(cards).filter(id => !cards[id].photoReady).map(async id => {
          let photo: string | null = null;
          let cut: string | null = null;
          try {
            const [r, m] = await Promise.all([cardRead(supabase.rpc('player_photo_get', { p: id })), cardRead(readPhotoMask(id)).catch(() => null)]);
            if (r && !r.error && typeof r.data?.photo === 'string' && r.data.photo) photo = r.data.photo;
            if (photo && live) cut = await cutPhoto(photo, m?.mask ?? null);
          } catch { /* the standard silhouette is a visual fallback */ }
          if (live && !photoOverrides.current.has(id)) setLoad(old => old?.key === key && old.reload === reload && old.cards[id] ? { key, reload, cards: { ...old.cards, [id]: { ...old.cards[id], photo, cut, photoReady: true } } } : old);
        }));
      } catch { if (live) setLoad({ key, reload, cards: {} }); }
    })();
    return () => { live = false; };
  }, [key, reload]);

  // Portrait screen already reads and edits the same photo. Its successful
  // result refreshes the in-memory home preview without another round trip.
  const updatePhoto = useCallback((id: string, photo: string | null, cut: string | null = null) => {
    photoOverrides.current.add(id);
    setLoad(old => old?.key === key && old.reload === reload && old.cards[id] ? { key, reload, cards: { ...old.cards, [id]: { ...old.cards[id], photo, cut, photoReady: true } } } : old);
  }, [key, reload]);
  const current = load?.key === key && load.reload === reload ? load : null;
  const cards = current?.cards ?? {};
  const isLoading = (id: string) => !current || (Boolean(cards[id]) && !cards[id].photoReady);
  return { cards, isLoading, updatePhoto };
}
