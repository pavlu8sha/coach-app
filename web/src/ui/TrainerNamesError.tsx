import { tr } from '../i18n';

/** Список тренеров не загрузился: ошибка и повтор вместо пустого выбора. */
export default function TrainerNamesError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div role="alert" className="error" style={{ marginBottom: 8 }}>
      {tr('Не удалось загрузить список тренеров.')} {text}
      <button type="button" className="ks-btn secondary sm" style={{ marginTop: 8 }} onClick={onRetry}>{tr('Повторить')}</button>
    </div>
  );
}
