// Логика функции homework-video без обращений к сети. Тесты: tests/edge/homework-video-logic.test.mjs.
export const BUCKET = 'homework';
export const MAX_BYTES = 50 * 1024 * 1024;
export const LINK_SECONDS = 600;
export const EXT_MIME = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp' };
export const HEAD_BYTES = 64;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s) => typeof s === 'string' && UUID.test(s);

// Путь из базы обязан иметь вид <uuid игрока>/<uuid отправки>.<расширение>: другое не подписываем и не удаляем
export function safePath(path) {
  if (typeof path !== 'string') return false;
  const m = path.match(/^([^/]+)\/([^/.]+)\.(mp4|mov|webm|3gp)$/);
  return !!m && isUuid(m[1]) && isUuid(m[2]);
}

// Видео узнаем по содержимому: коробка ftyp (mp4, mov, 3gp), старый mov (moov, mdat, wide, free) или заголовок EBML (webm)
export function looksLikeVideo(head) {
  if (!(head instanceof Uint8Array) || head.length < 12) return false;
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true;
  const box = String.fromCharCode(...head.subarray(4, 8));
  if (box === 'ftyp') return !/^(heic|heix|mif1|avif|msf1|M4A |M4B )$/.test(String.fromCharCode(...head.subarray(8, 12))); // фото HEIC устроено так же
  return ['moov', 'mdat', 'wide', 'free'].includes(box);
}

// Файл целый: тип совпадает с расширением, у mp4/mov/3gp есть описание (moov) и сами кадры (mdat), и они не обрываются концом файла.
// read(from) отдает до 16 байт с этого места; весь файл не читаем. Хвост после найденных частей не разбираем: телефоны дописывают свое.
const MAX_BOXES = 64;
export async function completeVideo(head, size, ext, read) {
  if (!looksLikeVideo(head)) return false;
  const webm = head[0] === 0x1a;
  if (webm !== (ext === 'webm')) return false;
  if (webm) return String.fromCharCode(...head).includes('webm');
  let at = 0, moov = false, mdat = false;
  for (let i = 0; i < MAX_BOXES && at + 8 <= size; i++) {
    const b = at + 16 <= head.length ? head.subarray(at, at + 16) : await read(at);
    if (b.length < 8) return false;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const type = String.fromCharCode(...b.subarray(4, 8));
    let len = v.getUint32(0), min = 8;
    if (len === 1) {
      if (b.length < 16) return false;
      len = Number(v.getBigUint64(8));
      min = 16;
    } else if (len === 0) len = size - at; // часть до конца файла
    if (len < min || at + len > size) return false;
    if (type === 'moov') moov = true;
    if (type === 'mdat') mdat = true;
    if (moov && mdat) return true;
    at += len;
  }
  return false;
}

// Полный размер файла из ответа на запрос первых байт; null, если размер неизвестен
export function totalSize(status, contentRange, contentLength) {
  const raw = status === 206 ? /\/(\d+)$/.exec(contentRange ?? '')?.[1] : contentLength;
  return raw && /^\d+$/.test(raw) ? Number(raw) : null;
}

export const same = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

// Ошибка функции базы -> ответ. Тексты базы наружу отдаются только из известного списка.
const KNOWN = new Set(['homework is off', 'consent required', 'bad video', 'video too large', 'already accepted', 'already pending', 'task is locked', 'too many videos', 'storage full', 'not uploading', 'subscription ended', 'video limit reached']);
export function rpcFailure(error) {
  const code = error?.code ?? '';
  const message = String(error?.message ?? '');
  if (code === 'PGRST301' || /jwt/i.test(message)) return { status: 401, error: 'unauthorized' };
  if (code === '42501') return { status: 403, error: 'forbidden' };
  if (code === '22023') return { status: 400, error: KNOWN.has(message) ? message : 'bad_request' };
  return { status: 500, error: 'internal' };
}
