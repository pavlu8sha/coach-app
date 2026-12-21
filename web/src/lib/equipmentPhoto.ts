import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { fallbackError } from './userError';
import { tr } from '../i18n';

// Фото товара в каталоге экипировки (#1329, миграция 0357). Привязка к позиции своего клуба (eq_photo_*), не к ключам club_photos.
export const PRODUCT_PHOTO_MAX_BYTES = 204800;

export const productPhotoError = (m: string): string =>
  m.includes('42501') || m.includes('forbidden') ? tr('Менять фото может только администратор.')
  : m.includes('bad photo') ? tr('Файл не подошел: нужен JPEG или PNG до 200 КБ после уменьшения.')
  : m.includes('kit not in catalog') ? tr('Сначала сохраните позицию с ценой, потом добавьте фото.')
  : m.includes('Could not find the function') || m.includes('schema cache') ? tr('Фото товара еще не включено в базе (нужна миграция 0357).')
  : fallbackError(m);

const bytesOfBase64 = (b64: string) => Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

/** Перерисовывает файл в JPEG не шире 800 px и не тяжелее 200 КБ. Метаданные (EXIF) не переносятся: canvas хранит только пиксели. */
export async function shrinkProductPhoto(file: File, max = 800): Promise<{ base64: string; preview: string } | { error: string }> {
  if (!file.type.startsWith('image/')) return { error: tr('Выберите файл с фото (JPG или PNG).') };
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff'; // PNG с прозрачностью: белый фон вместо черного
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    for (const q of [0.85, 0.75, 0.65, 0.55, 0.45]) {
      const d = c.toDataURL('image/jpeg', q);
      const b64 = d.slice(d.indexOf(',') + 1);
      if (d.startsWith('data:image/jpeg;base64,') && bytesOfBase64(b64) <= PRODUCT_PHOTO_MAX_BYTES) return { base64: b64, preview: d };
    }
    return { error: tr('Фото слишком тяжелое. Выберите другое.') };
  } catch {
    return { error: tr('Не удалось открыть файл. Попробуйте другое фото.') };
  }
}

/** Загруженные фото товаров своего клуба: название позиции → data URL. Пока грузится или при ошибке карта пуста (витрина покажет встроенное фото). */
export function useEquipmentPhotos(enabled: boolean, reloadKey = 0): Record<string, string> {
  const [photos, setPhotos] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void (async () => {
      try {
        const l = await supabase.rpc('eq_photo_list');
        if (!live) return;
        const kits = l.error ? [] : ((l.data ?? []) as { kit: string }[]).map(x => x.kit);
        if (!kits.length) { setPhotos({}); return; }
        const got = await Promise.all(kits.map(async kit => {
          try {
            const r = await supabase.rpc('eq_photo_get', { k: kit });
            return !r.error && typeof r.data === 'string' && r.data ? ([kit, `data:image/jpeg;base64,${r.data}`] as [string, string]) : null;
          } catch { return null; }
        }));
        if (live) setPhotos(Object.fromEntries(got.filter((x): x is [string, string] => !!x)));
      } catch { /* витрина остается со встроенными фото */ }
    })();
    return () => { live = false; };
  }, [enabled, reloadKey]);
  return photos;
}

export async function saveProductPhoto(kit: string, base64: string): Promise<string | null> {
  const r = await supabase.rpc('eq_photo_set', { k: kit, photo: base64 });
  return r.error ? productPhotoError(r.error.message) : null;
}

export async function removeProductPhoto(kit: string): Promise<string | null> {
  const r = await supabase.rpc('eq_photo_remove', { k: kit });
  return r.error ? productPhotoError(r.error.message) : null;
}
