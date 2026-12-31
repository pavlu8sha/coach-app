import { useEffect, useRef, useState } from 'react';
import { homeworkError, videoLink, youtubeId } from '../lib/homework';
import { tr } from '../i18n';
import '../screens/Homework.css';

/** Видеоурок тренера с YouTube прямо в приложении: окно Telegram никуда не уходит. */
export function LessonVideo({ url, title }: { url: string | null | undefined; title: string }) {
  const id = youtubeId(url);
  if (!id) return null;
  // Без referrer YouTube отказывает во встраивании, поэтому передаем только адрес сайта
  return <iframe className="hw-video" src={`https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0`} title={tr('Видеоурок: {title}', { title })}
    loading="lazy" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />;
}

/** Видео ребенка: ссылку на 10 минут берем только по нажатию, поэтому просмотр не идет сам и право проверяется каждый раз. */
export function SubmissionVideo({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const link = await videoLink(id);
      if (live.current) setUrl(link);
    } catch (e) {
      if (live.current) setError(homeworkError(e));
    } finally {
      if (live.current) setBusy(false);
    }
  };
  if (url) return <video className="hw-video" src={url} controls playsInline preload="metadata" aria-label={tr('Видео ребенка')}
    onError={() => { setUrl(null); setError(tr('Видео не открылось: ссылка устарела или телефон не поддерживает этот формат. Попробуйте еще раз.')); }} />;
  return (
    <div>
      <div className="hw-video-stub">
        <button type="button" className="ks-btn sm" disabled={busy} onClick={() => void open()}>{busy ? tr('Открываю…') : tr('Смотреть видео')}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
