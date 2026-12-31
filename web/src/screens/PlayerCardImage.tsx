import { clubDay } from '../lib/clubTime';
import { useCardBrand } from '../lib/cardBrand';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { BackNav } from '../ui/nav';
import PlayerCardLink from './PlayerCardLink';
import CardBackView from './CardBackView';
import { errMsg } from '../lib/coach';
import { inTelegram } from '../lib/telegram';
import { useClubColor } from '../ui/telegram-theme';
import { PhotoError, encodePhoto, openPhoto, photoFailText, type PhotoCrop } from '../lib/photoPrepare';
import { cutPhoto } from '../lib/photoCut';
import { readPhotoMask } from '../lib/photoMask';
import { CutCancelled, CutError, buildMask, cutFailText } from '../lib/cutoutMask';
import PhotoFrame from './PhotoFrame';
import { CARD_THEMES, cardAlt, cardFileName, cardModel, loadCardOpts, renderCardPng, saveCardOpts, type CardInput, type CardOpts, type CardTheme } from '../lib/playerCard';
import { tr } from '../i18n';
const tbilisiToday = () => clubDay();

// Личная карточка-изображение (К1; условия в docs/PLAYER_CARD_IMAGE_ACCEPTANCE.md).
// Данные только те, что профиль уже получил; на сервер ничего не пишется, ссылки нет.

const canShareFiles = () => {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([], 'a.png', { type: 'image/png' })] });
  } catch {
    return false;
  }
};

type PhotoState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; photo: string | null; canEdit: boolean; /** игрок без фона (адрес PNG) */ cut: string | null; /** версия фото; null — сервер без 0449, переключателя нет */ rev: string | null };

/** Фото вместе с контуром. Сбой чтения контура — тоже ошибка: иначе карточка молча сохранилась бы со старым фоном. */
async function readPhoto(playerId: string): Promise<PhotoState> {
  const got = await Promise.all([supabase.rpc('player_photo_get', { p: playerId }), readPhotoMask(playerId)]).catch(() => null);
  if (!got) return { status: 'error' };
  const [r, m] = got;
  if (r.error || !m) return { status: 'error' };
  const d = (r.data ?? {}) as { photo?: string | null; can_edit?: boolean };
  const photo = d.photo ?? null;
  return { status: 'ready', photo, canEdit: d.can_edit === true, cut: photo ? await cutPhoto(photo, m.mask) : null, rev: m.rev };
}

export default function PlayerCardImage({ playerId, input, onBack, managedBack = false, onPhotoChange }: { playerId: string; input: CardInput; onBack: () => void; managedBack?: boolean; onPhotoChange?: (photo: string | null, cut: string | null) => void }) {
  const [opts, setOpts] = useState<CardOpts>(() => loadCardOpts(playerId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState<string | null>(null); // то, что рисует renderCardPng: на экране ровно будущий файл
  const [previewFailed, setPreviewFailed] = useState(false);
  const urlRef = useRef<string | null>(null);
  // фото хранится только в состоянии экрана (модульного кэша нет): при смене игрока прежнее фото не показывается
  const [ph, setPh] = useState<PhotoState>({ status: 'loading' });
  const [phBusy, setPhBusy] = useState(false);
  const [phError, setPhError] = useState<string | null>(null);
  const [cutting, setCutting] = useState<false | 'work' | 'save'>(false); // идет вырезание фона (переключатель уже показан включенным): 'work' можно отменить, 'save' уже сохраняется
  const cutStop = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [framing, setFraming] = useState<HTMLCanvasElement | null>(null); // выбранный файл, пока родитель ставит кадр (Ф2.11)
  const [loadedFor, setLoadedFor] = useState(playerId);
  const curPlayer = useRef(playerId); // актуальный игрок: поздний ответ прежнего не применяется
  curPlayer.current = playerId;
  const [backUrl, setBackUrl] = useState<string | null>(null); // адрес для QR на обороте: только в памяти, пока открыт режим
  const [saved, setSaved] = useState<string | null>(null); // картинка для сохранения долгим нажатием (только в Telegram)
  const savedRef = useRef<string | null>(null); // тот же адрес для отзыва при закрытии, смене игрока и размонтировании
  const setSavedUrl = (next: string | null) => {
    if (savedRef.current) URL.revokeObjectURL(savedRef.current);
    savedRef.current = next;
    setSaved(next);
  };
  if (loadedFor !== playerId) { setLoadedFor(playerId); setPhBusy(false); setCutting(false); setPhError(null); setFraming(null); setPh({ status: 'loading' }); setOpts(loadCardOpts(playerId)); setPreview(null); setPreviewFailed(false); if (savedRef.current) { URL.revokeObjectURL(savedRef.current); savedRef.current = null; } setSaved(null); setBackUrl(null); }
  const color = useClubColor();
  const m = { ...cardModel(input, opts, tbilisiToday()), color };
  const allOn = cardModel(input, { ...opts, number: true, position: true, group: true, year: true }, tbilisiToday()); // что есть у игрока независимо от переключателей карточки
  const fileName = cardFileName(m.first, m.last);
  const closeSaved = () => setSavedUrl(null);

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); if (savedRef.current) URL.revokeObjectURL(savedRef.current); }, []);
  // Ушли с экрана или открыли другого игрока: обработка прекращается, контур не сохраняется (#1509).
  useEffect(() => () => cutStop.current?.abort(), [playerId]);
  const loadPhoto = useCallback(async () => {
    setPh({ status: 'loading' });
    const next = await readPhoto(playerId);
    if (curPlayer.current === playerId) setPh(next);
  }, [playerId]);
  useEffect(() => {
    let live = true;
    void readPhoto(playerId).then(next => { if (live) setPh(next); });
    return () => { live = false; };
  }, [playerId]);
  const notifyPhoto = useRef(onPhotoChange);
  notifyPhoto.current = onPhotoChange;
  useEffect(() => { if (ph.status === 'ready' && loadedFor === playerId) notifyPhoto.current?.(ph.photo, ph.cut); }, [ph, loadedFor, playerId]);
  const photoUrl = ph.status === 'ready' && ph.photo && opts.photo ? ph.cut ?? `data:image/jpeg;base64,${ph.photo}` : null;
  const brand = useCardBrand(); // null, пока паспорт клуба грузится: чужое название на карточку не ставим (#1236 Т4)
  const cardKey = JSON.stringify([m, photoUrl, brand]);
  useEffect(() => {
    if (ph.status === 'loading' || !brand) return; // пока неизвестно, есть ли фото, не рисуем «без фото»: нет кадра, который потом изменится
    let live = true;
    void (async () => {
      try {
        const blob = await renderCardPng(m, photoUrl, brand);
        if (!live) return;
        const url = URL.createObjectURL(blob);
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = url;
        setPreview(url);
        setPreviewFailed(false);
      } catch {
        if (live) setPreviewFailed(true);
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardKey, ph.status]);
  const photoFail = (e: unknown) => (e instanceof PhotoError ? photoFailText[e.kind] : e instanceof CutError ? cutFailText[e.kind] : tr('Не удалось сохранить фото. Попробуйте еще раз.'));
  const choose = async (f: File | undefined) => {
    if (!f) return;
    const forId = playerId;
    const stale = () => curPlayer.current !== forId;
    setPhBusy(true);
    setPhError(null);
    try {
      const photo = await openPhoto(f);
      if (!stale()) setFraming(photo);
    } catch (e) {
      if (!stale()) setPhError(photoFail(e));
    } finally {
      if (!stale()) setPhBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const upload = async (source: HTMLCanvasElement, crop: PhotoCrop) => {
    const forId = playerId;
    const stale = () => curPlayer.current !== forId;
    setPhBusy(true);
    setPhError(null);
    try {
      const photo = await encodePhoto(source, crop);
      if (stale()) return;
      const r = await supabase.rpc('player_photo_set', { p: forId, photo });
      if (stale()) return;
      if (r.error) return setPhError(errMsg(r.error));
      const hadCut = ph.status === 'ready' && ph.cut !== null;
      const m = await readPhotoMask(forId).catch(() => null); // версия нового фото для «Убрать фон»; прежний контур сервер стер
      if (stale()) return;
      const rev = m?.rev ?? null;
      setPh(prev => ({ status: 'ready', photo, canEdit: prev.status === 'ready' ? prev.canEdit : true, cut: null, rev }));
      setFraming(null);
      if (hadCut && rev) await cutOut(photo, rev); // фон был убран: убираем и на новом фото
    } catch (e) {
      if (!stale()) setPhError(photoFail(e));
    } finally {
      if (!stale()) setPhBusy(false);
    }
  };
  /** Ответа нет или он с ошибкой: изменение могло и примениться. Перечитываем фото; сообщение нужно, только если нужного вида нет (#1509). */
  const settle = async (e: unknown, done: (s: { photo: string | null; cut: string | null }) => boolean) => {
    const forId = playerId;
    const next = await readPhoto(forId);
    if (curPlayer.current !== forId) return;
    if (next.status === 'ready') {
      setPh(next);
      if (done(next)) return;
    }
    setPhError(errMsg(e));
  };
  /** Строит контур и сохраняет его. Ошибка показывается, фото остается со своим фоном. До сохранения можно отменить. */
  const cutOut = async (photo: string, rev: string) => {
    const forId = playerId;
    const stop = new AbortController();
    cutStop.current = stop;
    const stale = () => curPlayer.current !== forId || stop.signal.aborted;
    setCutting('work');
    try {
      const mask = await buildMask(photo, stop.signal);
      if (stale()) return;
      const cut = await cutPhoto(photo, mask);
      if (stale()) return;
      if (!cut) throw new CutError('run');
      setCutting('save');
      const r = await Promise.resolve(supabase.rpc('player_photo_mask_set', { p: forId, mask, rev })).catch((error: unknown) => ({ error: error as { code?: string; message: string } }));
      if (stale()) return;
      if (r.error?.code === '55000') {
        await loadPhoto(); // фото заменили на другом устройстве: показываем действующее
        if (!stale()) setPhError(tr('Фото уже заменили. Проверьте его и включите «Убрать фон» еще раз.'));
        return;
      }
      if (r.error) return await settle(r.error, s => s.photo === photo && s.cut !== null);
      setPh(prev => (prev.status === 'ready' && prev.photo === photo ? { ...prev, cut } : prev));
    } catch (e) {
      if (!stale() && !(e instanceof CutCancelled)) setPhError(photoFail(e));
    } finally {
      if (cutStop.current === stop) cutStop.current = null;
      if (curPlayer.current === forId) setCutting(false);
    }
  };
  const toggleCut = async (on: boolean) => {
    if (ph.status !== 'ready' || !ph.photo || !ph.rev) return;
    const forId = playerId;
    setPhBusy(true);
    setPhError(null);
    if (on) await cutOut(ph.photo, ph.rev);
    else {
      const r = await Promise.resolve(supabase.rpc('player_photo_mask_set', { p: forId, mask: null, rev: null })).catch((error: unknown) => ({ error }));
      if (curPlayer.current !== forId) return;
      if (r.error) await settle(r.error, s => s.cut === null);
      else setPh(prev => (prev.status === 'ready' ? { ...prev, cut: null } : prev));
    }
    if (curPlayer.current === forId) setPhBusy(false);
  };
  const removePhoto = async () => {
    const forId = playerId;
    setPhBusy(true);
    setPhError(null);
    const r = await Promise.resolve(supabase.rpc('player_photo_remove', { p: forId })).catch((error: unknown) => ({ error }));
    if (curPlayer.current !== forId) return;
    if (r.error) await settle(r.error, s => s.photo === null);
    if (curPlayer.current !== forId) return;
    setPhBusy(false);
    if (r.error) return;
    setPh(prev => ({ status: 'ready', photo: null, canEdit: prev.status === 'ready' ? prev.canEdit : true, cut: null, rev: null }));
  };
  const set = (patch: Partial<CardOpts>) => {
    const next = { ...opts, ...patch };
    setOpts(next);
    saveCardOpts(playerId, next);
  };

  const make = async () => {
    setBusy(true);
    setError(false);
    try {
      if (!brand) throw new Error('club profile is loading');
      return await renderCardPng(m, photoUrl, brand);
    } catch {
      setError(true);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const forPlayer = playerId;
    const blob = await make();
    if (!blob || curPlayer.current !== forPlayer) return; // игрока сменили, пока строился файл
    const url = URL.createObjectURL(blob);
    // В Telegram скачивание по ссылке уводит окно на файл: приложения не видно, «Назад» не работает.
    // Поэтому картинка открывается внутри приложения (экран-режим, закрывается через BackNav), сохранить можно долгим нажатием.
    if (inTelegram()) { setSavedUrl(url); return; }
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const share = async () => {
    const blob = await make();
    if (!blob) return;
    try {
      await navigator.share({ files: [new File([blob], fileName, { type: 'image/png' })], title: tr('Карточка игрока') });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(true);
    }
  };

  const fields: { k: 'number' | 'position' | 'group' | 'year'; label: string }[] = [
    { k: 'number', label: tr('Номер') },
    { k: 'position', label: tr('Позиция') },
    { k: 'group', label: tr('Группа') },
    { k: 'year', label: tr('Год рождения') },
  ];

  if (framing) return <PhotoFrame photo={framing} busy={phBusy} error={phError} onSave={c => void upload(framing, c)} onBack={() => { setFraming(null); setPhError(null); }} />;

  if (saved) {
    return (
      <main className="page">
        <div style={{ marginBottom: 8 }}>
          <BackNav onBack={closeSaved} />
        </div>
        <img className="ks-pcard" src={saved} alt={tr('Сохраняемая карточка: {x}', { x: cardAlt(m, photoUrl !== null) })} />
        {canShareFiles() && <button type="button" className="ks-btn" disabled={busy} onClick={() => void share()}>{tr('Поделиться')}</button>}
        <p className="muted">
          {canShareFiles()
            ? tr('Нажмите «Поделиться», затем «Сохранить изображение». Если не получилось, нажмите на картинку и удерживайте ее.')
            : tr('Нажмите на картинку и удерживайте ее, затем выберите «Сохранить в Фото».')} {tr('«Назад» вернет к карточке.')}
        </p>
      </main>
    );
  }

  return (
    <>
    <main className="page">
      <div style={{ marginBottom: 8 }}>
        <BackNav onBack={onBack} managed={managedBack} />
      </div>
      {preview ? (
        <img className="ks-pcard" src={preview} alt={cardAlt(m, photoUrl !== null)} />
      ) : (
        <div className="ks-pcard ks-pcard-wait" role={previewFailed ? 'alert' : undefined} aria-label={tr('Карточка строится')}>
          {previewFailed ? tr('Не удалось построить карточку. Измените поле или откройте экран заново.') : tr('Строю карточку…')}
        </div>
      )}

      <section className="ks-card" aria-label={tr('Вид карточки')}>
        <h2 style={{ marginTop: 0 }}>{tr('Что показывать')}</h2>
        {fields.map(f => (
          <label key={f.k} className="ks-pcard-opt">
            <input type="checkbox" checked={opts[f.k]} onChange={e => set({ [f.k]: e.target.checked })} />
            <span>{f.label}</span>
          </label>
        ))}
        {ph.status === 'ready' && ph.photo && (
          <label className="ks-pcard-opt">
            <input type="checkbox" checked={opts.photo} onChange={e => set({ photo: e.target.checked })} />
            <span>{tr('Фото')}</span>
          </label>
        )}
        <div role="radiogroup" aria-label={tr('Цвет')} className="ks-pcard-themes">
          {CARD_THEMES.map(t => (
            <label key={t.value} className="ks-pcard-opt">
              <input type="radio" name="pcard-theme" checked={opts.theme === t.value} onChange={() => set({ theme: t.value as CardTheme })} />
              <span>{tr(t.label)}</span>
            </label>
          ))}
        </div>
      </section>

      <section className="ks-card" aria-label={tr('Фото')}>
        <h2 style={{ marginTop: 0 }}>{tr('Фото')}</h2>
        {ph.status === 'loading' && <p className="muted">{tr('Загружаю фото…')}</p>}
        {ph.status === 'error' && (
          <>
            <p className="muted">{tr('Не удалось загрузить фото. Карточку без него сохранять не будем, чтобы фото не пропало с картинки.')}</p>
            <button type="button" className="ks-btn secondary" onClick={() => void loadPhoto()}>{tr('Повторить')}</button>
          </>
        )}
        {ph.status === 'ready' && ph.canEdit && (
          <>
            <p className="muted">{tr('В приложении фото видят ребенок, родители с доступом к его профилю, администратор клуба и тренер его группы. По публичной ссылке фото видно, только если для нее включено поле «Фото».')}</p>
            <input ref={fileRef} type="file" accept="image/*" aria-label={tr('Выбрать фото')} hidden onChange={e => void choose(e.target.files?.[0])} />
            <div className="ks-pcard-actions">
              <button type="button" className="ks-btn secondary" disabled={phBusy} onClick={() => fileRef.current?.click()}>{ph.photo ? tr('Заменить фото') : tr('Добавить фото')}</button>
              {ph.photo && <button type="button" className="ks-btn secondary" disabled={phBusy} onClick={() => void removePhoto()}>{tr('Удалить фото')}</button>}
            </div>
            {ph.photo && ph.rev && (
              <>
                <label className="ks-pcard-opt">
                  <input type="checkbox" checked={cutting !== false || ph.cut !== null} disabled={phBusy} aria-describedby="ks-pcard-cut-hint" onChange={e => void toggleCut(e.target.checked)} />
                  <span>{tr('Убрать фон')}</span>
                </label>
                <p className="muted" id="ks-pcard-cut-hint" role="status">{cutting === 'work' ? tr('Убираю фон… Не закрывайте экран. В первый раз это может занять до двух минут.') : cutting === 'save' ? tr('Сохраняю фото…') : tr('Игрок останется на фоне клуба. Все считается на вашем устройстве, в первый раз загрузится около 8 МБ.')}</p>
                {cutting === 'work' && <button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} onClick={() => cutStop.current?.abort()}>{tr('Не убирать фон')}</button>}
              </>
            )}
          </>
        )}
        {ph.status === 'ready' && !ph.canEdit && !ph.photo && <p className="muted">{tr('Фото добавляет родитель.')}</p>}
        {phError && <p role="alert" className="error">{phError}</p>}
      </section>

      {ph.status === 'ready' && ph.canEdit && <PlayerCardLink key={playerId} playerId={playerId} theme={opts.theme} onShowBack={setBackUrl} filled={{ first_name: Boolean(input.firstName?.trim()), last_name: Boolean(input.lastName?.trim()), position: Boolean(input.position?.trim()), number: allOn.number !== null, group: allOn.group !== null, birth_year: allOn.year !== null }} />}

      {error && <p role="alert" className="error">{tr('Не удалось создать картинку. Попробуйте еще раз.')}</p>}
      <div className="ks-pcard-actions">
        <button type="button" className="ks-btn" disabled={busy || ph.status !== 'ready'} onClick={() => void save()}>{tr('Сохранить картинку')}</button>
        {canShareFiles() && <button type="button" className="ks-btn secondary" disabled={busy || ph.status !== 'ready'} onClick={() => void share()}>{tr('Поделиться')}</button>}
      </div>
      <p className="muted">{tr('Картинка остается у вас на устройстве и сама ссылку не создает. Если файл не скачался, нажмите на картинку и удерживайте ее, затем выберите «Сохранить».')}</p>
    </main>
    {backUrl && <CardBackView url={backUrl} theme={opts.theme} season={m.season} onClose={() => setBackUrl(null)} />}
    </>
  );
}
