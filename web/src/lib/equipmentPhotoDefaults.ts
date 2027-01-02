import { defaultPhoto } from './photos';

// The size catalog (0237) uses «форма», while the club showcase also uses «комплект».
// Match only these documented aliases. Never change the actual order or size lookup key.
const PHOTO_BY_KIT = new Map([
  ['тренировочная форма', 'kit-train'], ['тренировочный комплект', 'kit-train'],
  ['игровая форма', 'kit-game'], ['игровой комплект', 'kit-game'],
  ['вратарская форма', 'kit-gk'], ['вратарский комплект', 'kit-gk'],
  ['спортивный костюм', 'suit'], ['дождевик', 'rain-front'],
  ['термобелье', 'kit-thermal'], ['термобель\u0451', 'kit-thermal'], ['шапка', 'kit-beanie'],
]);

export const equipmentPhotoKey = (kit: string) => PHOTO_BY_KIT.get(kit.trim().replace(/\s+/g, ' ').toLowerCase());

// Стандартные картинки грузятся, пока строк каталога еще нет: иначе строки появляются с пустыми местами.
export function preloadDefaultProductPhotos():void{
  for(const key of new Set(PHOTO_BY_KIT.values())){const img=new Image();img.src=defaultPhoto(key);}
}
