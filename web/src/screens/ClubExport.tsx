import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { createClubExport, type ExportError } from '../lib/clubExport';
import { tgApp } from '../lib/telegram';
import { useConfirm } from '../ui/ConfirmSheet';

// «Выгрузка данных» (0447). Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, В1–В11.
// Файл открывается отдельным нажатием, когда ссылка уже готова: окно, открытое после долгого ожидания, блокируют и браузер, и Telegram.
const errorText = (e: ExportError) =>
  e === 'forbidden' ? tr('Выгрузка доступна только владельцу клуба.')
    : e === 'too_many' ? tr('За час можно сделать не больше 5 выгрузок. Попробуйте позже.')
    : e === 'not_installed' ? tr('Выгрузка еще не установлена на сервере.')
    : e === 'incomplete' ? tr('Не удалось прочитать все данные, поэтому файл не создан. Попробуйте еще раз.')
    : e === 'network' ? tr('Нет связи. Проверьте интернет и попробуйте еще раз.')
    : tr('Не удалось подготовить файл. Попробуйте еще раз.');

export default function ClubExport() {
  const [state, setState] = useState<'idle' | 'busy' | 'ready' | 'expired'>('idle');
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<ExportError | null>(null);
  const { ask, dialog } = useConfirm();
  const live = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; clearTimeout(timer.current); };
  }, []);

  const start = async () => {
    const yes = await ask({
      title: tr('Подготовить файл?'),
      note: tr('В файле будут личные данные детей и родителей. Храните его у себя и не пересылайте в чаты.'),
      confirmLabel: tr('Подготовить'),
    });
    if (!yes || !live.current) return;
    clearTimeout(timer.current);
    setState('busy'); setError(null); setUrl(null);
    const r = await createClubExport();
    if (!live.current) return;
    if (!r.ok) { setError(r.error); setState('idle'); return; }
    setUrl(r.url); setState('ready');
    // чуть раньше сервера: кнопка не ведет на уже закрытую ссылку
    timer.current = setTimeout(() => { setUrl(null); setState('expired'); }, Math.max(5, r.seconds - 5) * 1000);
  };

  const app = tgApp();
  const viaTelegram = typeof app?.openLink === 'function';
  return (
    <main className="page">
      <h1>{tr('Выгрузка данных')}</h1>
      <p>{tr('Все данные клуба одним файлом Excel: игроки, родители, абонементы, оплаты, посещаемость и матчи.')}</p>
      <p className="muted">{tr('Фото, зарплаты и расходы в файл не входят. Родители, которые отозвали согласие, тоже.')}</p>
      <div aria-live="polite">
        {state === 'busy' && <p role="status">{tr('Собираем файл. Это может занять до минуты, не закрывайте экран.')}</p>}
        {state === 'ready' && <p role="status">{tr('Файл готов. Ссылка работает минуту.')}</p>}
        {state === 'expired' && <p role="status">{tr('Время ссылки истекло. Если файл не скачался, подготовьте его еще раз.')}</p>}
      </div>
      {error && <p className="error" role="alert">{errorText(error)}</p>}
      <div className="ks-btns">
        {state === 'ready' && url
          ? viaTelegram
            ? <button type="button" className="ks-btn" onClick={() => app!.openLink!(url)}>{tr('Скачать файл')}</button>
            : <a className="ks-btn" href={url} target="_blank" rel="noopener noreferrer">{tr('Скачать файл')}</a>
          : <button type="button" className="ks-btn" disabled={state === 'busy'} onClick={() => void start()}>{tr('Подготовить файл')}</button>}
      </div>
      {dialog}
    </main>
  );
}
