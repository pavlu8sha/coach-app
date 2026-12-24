import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { BackNav } from '../ui/nav';
import { showScreenTop } from '../nav/react';
import { tgApp } from '../lib/telegram';
import { PHOTO_H, PHOTO_W, PHOTO_ZOOM_MAX, clampCrop, defaultCrop, maxCropWidth, zoomCrop, type PhotoCrop } from '../lib/photoPrepare';
import { tr } from '../i18n';

const RATIO = PHOTO_H / PHOTO_W;
type Pt = { x: number; y: number };

// Выбор кадра для фото карточки (Ф2.11, docs/PLAYER_PHOTO_ACCEPTANCE.md): рамка 5:7, фото двигается и увеличивается под ней.
export default function PhotoFrame({ photo, busy, error, onSave, onBack }: { photo: HTMLCanvasElement; busy: boolean; error: string | null; onSave: (crop: PhotoCrop) => void; onBack: () => void }) {
  const { width, height } = photo;
  const [crop, setCrop] = useState<PhotoCrop>(() => defaultCrop(width, height));
  const frame = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const fingers = useRef(new Map<number, Pt>());

  useEffect(() => {
    const el = layer.current;
    el?.replaceChildren(photo); // показываем тот же холст, из которого берется файл
    return () => { el?.replaceChildren(); };
  }, [photo]);
  useEffect(showScreenTop, []); // экран открывают снизу карточки, рамка должна быть видна сразу
  useEffect(() => {
    // свайп вниз по фото не должен сворачивать мини-приложение
    const app = tgApp();
    if (!app?.disableVerticalSwipes || !app.enableVerticalSwipes || app.isVerticalSwipesEnabled === false) return;
    app.disableVerticalSwipes();
    return () => app.enableVerticalSwipes?.();
  }, []);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (busy) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => { fingers.current.delete(e.pointerId); };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const all = fingers.current;
    const box = frame.current?.getBoundingClientRect();
    if (busy || !box?.width || !all.has(e.pointerId)) return;
    const view = () => {
      const [a, b] = [...all.values()];
      return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : { ...a, d: 0 };
    };
    const was = view();
    all.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = view();
    setCrop(c => {
      const k = c.w / box.width; // точек фото в одной точке экрана
      const moved = clampCrop({ ...c, x: c.x - (now.x - was.x) * k, y: c.y - (now.y - was.y) * k }, width, height);
      if (!was.d || !now.d) return moved;
      return zoomCrop(moved, (moved.w * was.d) / now.d, (now.x - box.left) / box.width, (now.y - box.top) / (box.width * RATIO), width, height);
    });
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (!step || busy) return;
    e.preventDefault();
    setCrop(c => clampCrop({ ...c, x: c.x + step[0] * c.w * 0.03, y: c.y + step[1] * c.w * 0.03 }, width, height));
  };

  const max = maxCropWidth(width, height);
  const zoom = max / crop.w;
  const pct = (v: number) => `${v * 100}%`;
  return (
    <main className="page">
      <div style={{ marginBottom: 8 }}>
        <BackNav onBack={() => { if (!busy) onBack(); }} />{/* пока идет сохранение, экран ждет ответа: иначе при ошибке кадр пропал бы (Ф2.11ж) */}
      </div>
      <h1>{tr('Кадр фото')}</h1>
      <p className="muted" id="ks-photo-frame-hint">{tr('Двигайте фото пальцем, увеличивайте двумя пальцами или ползунком. В темных местах будут логотип, имя и номер.')}</p>
      <div ref={frame} className="ks-photo-frame" role="group" tabIndex={0} aria-label={tr('Рамка карточки')} aria-describedby="ks-photo-frame-hint"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onKeyDown={key}>
        <div ref={layer} className="ks-photo-frame-layer" style={{ width: pct(width / crop.w), height: pct(height / (crop.w * RATIO)), left: pct(-crop.x / crop.w), top: pct(-crop.y / (crop.w * RATIO)) }} />
        <div className="ks-photo-frame-shade" aria-hidden="true" />
      </div>
      <label className="ks-photo-frame-zoom">
        <span>{tr('Масштаб')}</span>
        <input type="range" min={1} max={PHOTO_ZOOM_MAX} step={0.01} value={zoom} disabled={busy} onChange={e => { const w = max / Number(e.target.value); setCrop(c => zoomCrop(c, w, 0.5, 0.5, width, height)); }} />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="ks-pcard-actions">
        <button type="button" className="ks-btn" disabled={busy} onClick={() => onSave(crop)}>{busy ? tr('Сохраняю фото…') : tr('Сохранить фото')}</button>
      </div>
    </main>
  );
}
