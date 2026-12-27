import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { today } from '../lib/coach';
import {useEquipmentProductPhotos} from './useEquipmentProductPhotos';

interface Kit { kit: string; price: number }

// Both roles use the existing catalog and size endpoints; this does not change order writes.
// Staff may still enter a manual size when suggestions are unavailable. Parent orders still require the current size list.
export function useOrderCatalog(includeProductPhotos=false) {
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [sizes, setSizes] = useState<Record<string, string[]>>({});
  const [catalogError, setCatalogError] = useState(false);
  const [sizesError, setSizesError] = useState(false);
  const [sizesLoading, setSizesLoading] = useState(true);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    setCatalogError(false);
    setSizesError(false);
    setSizesLoading(true);
    setKits(null);
    setSizes({});
    void Promise.resolve(supabase.from('equipment_catalog').select('kit, price, valid_from').lte('valid_from', today()).order('valid_from', { ascending: false }))
      .then(c => {
        if (!live) return;
        if (c.error) { setCatalogError(true); return; }
        const seen = new Map<string, Kit>();
        ((c.data ?? []) as { kit: string; price: number }[]).forEach(k => {
          if (!seen.has(k.kit)) seen.set(k.kit, { kit: k.kit, price: Number(k.price) });
        });
        setKits([...seen.values()].sort((a, b) => a.kit.localeCompare(b.kit, 'ru')));
      }).catch(() => { if (live) setCatalogError(true); });
    void Promise.resolve(supabase.rpc('eq_kit_sizes')).then(s => {
      if (!live) return;
      if (s.error) { setSizesError(true); return; }
      const by: Record<string, string[]> = {};
      ((s.data ?? []) as { kit: string; size: string; sort: number }[]).forEach(r => { (by[r.kit] ??= []).push(r.size); });
      setSizes(by);
    }).catch(() => { if (live) setSizesError(true); }).finally(() => { if (live) setSizesLoading(false); });
    return () => { live = false; };
  }, [reload]);

  const photos=useEquipmentProductPhotos(includeProductPhotos?kits:null);
  return { kits, sizes, productPhotos:photos.listState==='ok'?photos.entries:undefined, photoError:photos.listState==='error'||photos.photoState==='error', refreshPhotos:photos.refresh, catalogError, sizesError, sizesLoading, loadError: catalogError || sizesError, refresh: () => setReload(n => n + 1) };
}
