import { useEffect, useRef, useState } from 'react';
import { CARD_THEMES, cardFileName, cardModel, loadCardOpts, renderCardPng, saveCardOpts, type CardInput, type CardOpts, type CardTheme } from '../lib/playerCard';
const tbilisiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Личная карточка-изображение (К1; условия в docs/PLAYER_CARD_IMAGE_ACCEPTANCE.md).
// Данные только те, что профиль уже получил; на сервер ничего не пишется, ссылки нет.

const canShareFiles = () => {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([], 'a.png', { type: 'image/png' })] });
  } catch {
    return false;
  }
};

export default function PlayerCardImage({ playerId, input, onBack }: { playerId: string; input: CardInput; onBack: () => void }) {
  const [opts, setOpts] = useState<CardOpts>(() => loadCardOpts(playerId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [ready, setReady] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const m = cardModel(input, opts, tbilisiToday());
  const theme = CARD_THEMES.find(t => t.value === opts.theme)!;
  const fileName = cardFileName(m.first, m.last);

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  const set = (patch: Partial<CardOpts>) => {
    const next = { ...opts, ...patch };
    setOpts(next);
    saveCardOpts(playerId, next);
    setReady(null);
  };

  const make = async () => {
    setBusy(true);
    setError(false);
    try {
      return await renderCardPng(m);
    } catch {
      setError(true);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const blob = await make();
    if (!blob) return;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const url = URL.createObjectURL(blob);
    urlRef.current = url;
    setReady(url);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
  };
  const share = async () => {
    const blob = await make();
    if (!blob) return;
    try {
      await navigator.share({ files: [new File([blob], fileName, { type: 'image/png' })], title: 'Карточка игрока' });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(true);
    }
  };

  const fields: { k: 'number' | 'position' | 'group' | 'year'; label: string }[] = [
    { k: 'number', label: 'Номер' },
    { k: 'position', label: 'Позиция' },
    { k: 'group', label: 'Группа' },
    { k: 'year', label: 'Год рождения' },
  ];

  return (
    <main className="page">
      <div style={{ marginBottom: 8 }}>
        <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} onClick={onBack}>← К профилю</button>
      </div>
      <section aria-label="Карточка игрока" className={`ks-pcard ks-pcard-${opts.theme}`} style={{ background: `linear-gradient(135deg, ${theme.from}, ${theme.to})` }}>
        <p className="ks-pcard-club">FC KICKSTART</p>
        {m.number !== null && <p className="ks-pcard-num">{m.number}</p>}
        <h1 className="ks-pcard-name">
          <span>{m.first}</span>
          {m.last && <span>{m.last}</span>}
        </h1>
        <ul className="ks-pcard-facts">
          {m.position && <li>{m.position}</li>}
          {m.group && <li>{m.group}</li>}
          {m.year && <li>Год рождения: {m.year}</li>}
        </ul>
      </section>

      <section className="ks-card" aria-label="Вид карточки">
        <h2 style={{ marginTop: 0 }}>Что показывать</h2>
        {fields.map(f => (
          <label key={f.k} className="ks-pcard-opt">
            <input type="checkbox" checked={opts[f.k]} onChange={e => set({ [f.k]: e.target.checked })} />
            <span>{f.label}</span>
          </label>
        ))}
        <div role="radiogroup" aria-label="Цвет" className="ks-pcard-themes">
          {CARD_THEMES.map(t => (
            <label key={t.value} className="ks-pcard-opt">
              <input type="radio" name="pcard-theme" checked={opts.theme === t.value} onChange={() => set({ theme: t.value as CardTheme })} />
              <span>{t.label}</span>
            </label>
          ))}
        </div>
      </section>

      {error && <p role="alert" className="error">Не удалось создать картинку. Попробуйте ещё раз.</p>}
      <div className="ks-pcard-actions">
        <button type="button" className="ks-btn" disabled={busy} onClick={() => void save()}>Сохранить картинку</button>
        {canShareFiles() && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void share()}>Поделиться</button>}
      </div>
      {ready && (
        <section className="ks-card" aria-label="Готовая картинка">
          <img className="ks-pcard-ready" src={ready} alt="Готовая карточка игрока" />
          <p className="muted">Если файл не скачался, нажмите на картинку и удерживайте её, затем выберите «Сохранить».</p>
        </section>
      )}
      <p className="muted">Картинка остаётся у вас на устройстве. Ссылку на карточку это не создаёт.</p>
    </main>
  );
}
