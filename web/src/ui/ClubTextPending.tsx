import { useClubProfile } from '../lib/clubProfile';
import { tr } from '../i18n';

/** Вместо текста согласия, пока паспорт клуба не загружен (#1236 Т2): чужой текст не показываем и согласие на него не берем. */
export default function ClubTextPending() {
  const p = useClubProfile();
  if (p.status === 'loading') return <p role="status" className="muted note">{tr('Загружаю правила клуба…')}</p>;
  return (
    <p role="alert" className="error">
      {tr('Не удалось загрузить правила клуба.')} <button type="button" className="link-btn" onClick={p.retry}>{tr('Повторить')}</button>
    </p>
  );
}
