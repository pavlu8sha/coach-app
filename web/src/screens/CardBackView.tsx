import { useEffect, useRef, useState } from 'react';
import { BackNav } from '../ui/nav';
import { renderCardBackPng, type CardTheme } from '../lib/playerCard';
import { useClubColor } from '../ui/telegram-theme';
import { useCardBrand } from '../lib/cardBrand';
import { inTelegram } from '../lib/telegram';
import { tr } from '../i18n';

const canShareFiles = () => {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([], 'a.png', { type: 'image/png' })] });
  } catch {
    return false;
  }
};

/** Оборот карточки с QR (docs/PLAYER_CARD_BACK_ACCEPTANCE.md). Режим поверх экрана карточки: экран под ним остается, адрес ссылки не теряется.
 *  Адрес живет только в памяти этого режима и в картинке; нигде не сохраняется. */
export default function CardBackView({ url, theme, season, onClose }: { url: string; theme: CardTheme; season: string; onClose: () => void }) {
  const [img, setImg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const blobRef = useRef<Blob | null>(null);
  const urlRef = useRef<string | null>(null);
  const color = useClubColor();

  const brand = useCardBrand();
  useEffect(() => {
    if (!brand) return; // паспорт клуба еще грузится
    let alive = true;
    void renderCardBackPng(url, theme, season, brand, color).then(b => {
      if (!alive) return;
      blobRef.current = b;
      const u = URL.createObjectURL(b);
      urlRef.current = u;
      setImg(u);
    }).catch(() => { if (alive) setFailed(true); });
    return () => {
      alive = false;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    };
  }, [url, theme, season, brand, color]);

  const download = () => {
    if (!img) return;
    const a = document.createElement('a');
    a.href = img;
    a.download = 'karta-oborot.png';
    a.click();
  };
  const share = async () => {
    if (!blobRef.current) return;
    try {
      await navigator.share({ files: [new File([blobRef.current], 'karta-oborot.png', { type: 'image/png' })], title: tr('Оборот карточки игрока') });
    } catch { /* закрыли окно отправки */ }
  };

  return (
    <div role="dialog" aria-label={tr('Оборот карточки')} style={{ position: 'fixed', inset: 0, zIndex: 50, overflowY: 'auto', background: 'var(--ks-bg, #f3f5fa)' }}>
      <main className="page">
        <div style={{ marginBottom: 8 }}>
          <BackNav onBack={onClose} />
        </div>
        {img ? (
          <img className="ks-pcard" src={img} alt={tr('Оборот карточки: код для открытия публичной страницы')} />
        ) : (
          <div className="ks-pcard ks-pcard-wait" role={failed ? 'alert' : undefined} aria-label={tr('Оборот строится')}>
            {failed ? tr('Не удалось построить оборот. Закройте и попробуйте еще раз.') : tr('Строю оборот…')}
          </div>
        )}
        <div className="ks-pcard-actions">
          {!inTelegram() && <button type="button" className="ks-btn" disabled={!img} onClick={download}>{tr('Сохранить оборот')}</button>}
          {canShareFiles() && <button type="button" className="ks-btn secondary" disabled={!img} onClick={() => void share()}>{tr('Поделиться')}</button>}
        </div>
        <p className="muted">
          {tr('Откройте камерой телефона: код ведет на публичную страницу карточки с теми полями, которые вы выбрали. Оборот можно распечатать. Если отключить или перевыпустить ссылку, этот код перестанет работать.')}
          {inTelegram() ? tr(' Чтобы сохранить, нажмите «Поделиться» и «Сохранить изображение».') : ''}
        </p>
      </main>
    </div>
  );
}
