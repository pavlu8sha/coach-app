import { fallbackError } from './userError';
import { useEffect, useState } from 'react';
import { useClubContent } from './clubProfile';
import { supabase } from './supabase';
import { tr } from '../i18n';

// Фото клуба: по умолчанию файл из /img/<ключ>.jpg, администратор может заменить его в приложении (таблица club_photos, миграция 0046).
export const PHOTO_SLOTS: { key: string; label: string; group: string }[] = [
  { key: 'club-logo', label: tr('Эмблема клуба'), group: tr('Клуб') },
  { key: 'camp-hero', label: tr('Сборы: обложка'), group: tr('Сборы') },
  { key: 'camp-snow', label: tr('Сборы: зимняя атмосфера'), group: tr('Сборы') },
  { key: 'camp-field', label: tr('Сборы: тренировка'), group: tr('Сборы') },
  { key: 'camp-room', label: tr('Сборы: номер отеля'), group: tr('Сборы') },
  { key: 'camp-ages', label: tr('Сборы: возрастные группы'), group: tr('Сборы') },
  { key: 'camp-life1', label: tr('Сборы: жизнь команды 1'), group: tr('Сборы') },
  { key: 'camp-life2', label: tr('Сборы: жизнь команды 2'), group: tr('Сборы') },
  { key: 'camp-family', label: tr('Сборы: семья'), group: tr('Сборы') },
  { key: 'camp-team', label: tr('Сборы: команда'), group: tr('Сборы') },
  { key: 'camp-promo', label: tr('Сборы: новогоднее предложение (рассрочка)'), group: tr('Сборы') },
  { key: 'kit-lineup', label: tr('Экипировка: все позиции'), group: tr('Экипировка') },
  { key: 'kit-train', label: tr('Тренировочный комплект'), group: tr('Экипировка') },
  { key: 'kit-game', label: tr('Игровой комплект'), group: tr('Экипировка') },
  { key: 'kit-game-back', label: tr('Игровой комплект: спина'), group: tr('Экипировка') },
  { key: 'kit-gk', label: tr('Вратарский комплект'), group: tr('Экипировка') },
  { key: 'kit-gk-detail', label: tr('Вратарский комплект: детали'), group: tr('Экипировка') },
  { key: 'suit', label: tr('Спортивный костюм'), group: tr('Экипировка') },
  { key: 'suit-fabric', label: tr('Костюм: ткань'), group: tr('Экипировка') },
  { key: 'rain-front', label: tr('Дождевик: спереди'), group: tr('Экипировка') },
  { key: 'rain-back', label: tr('Дождевик: сзади'), group: tr('Экипировка') },
  { key: 'rain-fabric', label: tr('Дождевик: ткань'), group: tr('Экипировка') },
  { key: 'rain-vent', label: tr('Дождевик: вентиляция'), group: tr('Экипировка') },
];

export const defaultPhoto = (key: string) => `/img/${key}.jpg`;

const urls = new Map<string, string>(); // ключ → загруженная замена (data URL)
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());
let known: Promise<Set<string>> | null = null; // ключи, у которых есть замена
const inflight = new Set<string>();
let generation = 0; // поздний ответ прежнего пользователя не принимается

const loadKnown = () =>
  (known ??= (async () => {
    const r = await supabase.from('club_photos').select('key');
    if (r.error) {
      known = null; // нет входа или сети: повторим при следующем показе
      return new Set<string>();
    }
    return new Set(((r.data ?? []) as { key: string }[]).map(x => x.key));
  })());

async function fetchOne(key: string) {
  if (urls.has(key) || inflight.has(key)) return;
  inflight.add(key);
  const gen = generation;
  const r = await supabase.from('club_photos').select('data').eq('key', key).limit(1);
  if (gen !== generation) return;
  inflight.delete(key);
  const d = ((r.data ?? []) as { data: string }[])[0]?.data;
  if (d) {
    urls.set(key, d);
    emit();
  }
}

/** Адрес фото: замена администратора, иначе файл из приложения (на них дети и форма Kickstart, поэтому только его клубу, #1236 Т3).
 *  Без ключа и без фото возвращает undefined: блок показывает цветную обложку. */
export function usePhoto(key?: string): string | undefined {
  const own = useClubContent() === 'own';
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick(n => n + 1);
    subs.add(f);
    if (key) void loadKnown().then(s => (s.has(key) ? fetchOne(key) : undefined));
    return () => void subs.delete(f);
  }, [key]);
  return key ? urls.get(key) ?? (own ? defaultPhoto(key) : undefined) : undefined;
}

/** Только замена, загруженная администратором (без файла приложения): эмблема клуба (#1236 Б10). */
export function usePhotoOverride(key: string): string | undefined {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick(n => n + 1);
    subs.add(f);
    void loadKnown().then(s => (s.has(key) ? fetchOne(key) : undefined));
    return () => void subs.delete(f);
  }, [key]);
  return urls.get(key);
}

export function Photo({ name, alt, className }: { name: string; alt: string; className?: string }) {
  return <img className={className} src={usePhoto(name)} alt={alt} loading="lazy" />;
}

const errText = (m: string) =>
  m.includes('42501') || m.includes('forbidden') ? tr('Менять фото может только администратор.')
  : m.includes('too large') ? tr('Файл слишком большой. Выберите другое фото.')
  : m.includes('Could not find the function') || m.includes('schema cache') ? tr('Редактор фото еще не включен в базе (нужна миграция 0046).')
  : fallbackError(m);

/** Сохраняет замену фото; возвращает текст ошибки или null. */
export async function savePhoto(key: string, dataUrl: string): Promise<string | null> {
  const r = await supabase.rpc('club_photo_set', { k: key, d: dataUrl });
  if (r.error) return errText(r.error.message);
  urls.set(key, dataUrl);
  known = loadKnown().then(s => new Set(s).add(key));
  emit();
  return null;
}

/** Возвращает исходное фото из приложения. */
export async function resetPhoto(key: string): Promise<string | null> {
  const r = await supabase.rpc('club_photo_clear', { k: key });
  if (r.error) return errText(r.error.message);
  urls.delete(key);
  known = loadKnown().then(s => {
    const n = new Set(s);
    n.delete(key);
    return n;
  });
  emit();
  return null;
}

/** Только для тестов: сброс кэша. */
export function resetPhotoCache() {
  generation += 1;
  urls.clear();
  known = null;
  inflight.clear();
}

/** Уменьшает выбранный файл до JPEG не шире 1200 px; ошибка — текст для администратора. */
export async function shrinkImage(file: File, max = 1200): Promise<{ dataUrl: string } | { error: string }> {
  if (!file.type.startsWith('image/')) return { error: tr('Выберите файл с фото (JPG или PNG).') };
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    for (const q of [0.82, 0.7, 0.55]) {
      const d = c.toDataURL('image/jpeg', q);
      if (d.length <= 880000) return { dataUrl: d };
    }
    return { error: tr('Фото слишком тяжелое. Выберите другое.') };
  } catch {
    return { error: tr('Не удалось открыть файл. Попробуйте другое фото.') };
  }
}

let lastAuthUser: string | undefined;
/** Подключается к onAuthStateChange в App.tsx: фото одного клуба не остаются следующему пользователю устройства (#1236). */
export function photosAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  const id = session?.user?.id;
  if (ev === 'SIGNED_OUT' || (id && lastAuthUser && id !== lastAuthUser)) { resetPhotoCache(); emit(); }
  if (ev === 'SIGNED_OUT') lastAuthUser = undefined;
  else if (id) lastAuthUser = id;
}
