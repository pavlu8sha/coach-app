import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { loadCardOpts, type CardInput } from './playerCard';
import { CARD_PLAYER_SELECT, playerCardInput, type CardPlayer } from './playerCardInput';

export type HomeCardData = { input: CardInput; photo: string | null; photoReady: boolean };
type Load = { key: string; cards: Record<string, HomeCardData> };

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
        const r = await supabase.from('players').select(CARD_PLAYER_SELECT).in('id', selected);
        if (!live || r.error || !Array.isArray(r.data)) return;
        const cards: Record<string, HomeCardData> = {};
        for (const row of r.data as unknown as CardPlayer[]) {
          if (!selectedSet.has(row.id) || typeof row.full_name !== 'string') continue;
          cards[row.id] = { input: playerCardInput(row), photo: null, photoReady: !loadCardOpts(row.id).photo };
        }
        setLoad({ key, cards });
        await Promise.all(Object.keys(cards).filter(id => !cards[id].photoReady).map(async id => {
          let photo: string | null = null;
          try {
            const r = await supabase.rpc('player_photo_get', { p: id });
            if (!r.error && typeof r.data?.photo === 'string' && r.data.photo) photo = r.data.photo;
          } catch { /* the standard silhouette is a visual fallback */ }
          if (live && !photoOverrides.current.has(id)) setLoad(old => old?.key === key && old.cards[id] ? { key, cards: { ...old.cards, [id]: { ...old.cards[id], photo, photoReady: true } } } : old);
        }));
      } catch { /* an optional card-detail read must not block the home */ }
    })();
    return () => { live = false; };
  }, [key, reload]);

  // Portrait screen already reads and edits the same photo. Its successful
  // result refreshes the in-memory home preview without another round trip.
  const updatePhoto = useCallback((id: string, photo: string | null) => {
    photoOverrides.current.add(id);
    setLoad(old => old?.key === key && old.cards[id] ? { key, cards: { ...old.cards, [id]: { ...old.cards[id], photo, photoReady: true } } } : old);
  }, [key]);
  return { cards: load?.key === key ? load.cards : {}, updatePhoto };
}
