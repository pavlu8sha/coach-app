import { tr } from '../i18n';

export type AttendanceMark = 'present' | 'absent';

/**
 * Кнопки «Был / Не был» с размерами общих групповых отметок (#1309).
 * Сетка `.ks-coach-attendance-actions` и стили `.ks-mark .mk` взяты из эталона
 * «Отметки → Группы» (Sessions.tsx), поэтому родитель должен иметь класс `ks-mark`.
 */
export default function AttendanceMarkButtons({ value, onSelect, disabled }: { value: AttendanceMark | null; onSelect: (m: AttendanceMark) => void; disabled?: boolean }) {
  return (
    <div className="ks-coach-attendance-actions">
      {([['present', tr('Был')], ['absent', tr('Не был')]] as const).map(([m, label]) => (
        <button key={m} type="button" className={`mk ${m}${value === m ? ' on' : ''}`} aria-pressed={value === m} disabled={disabled} onClick={() => onSelect(m)}>{label}</button>
      ))}
    </div>
  );
}
