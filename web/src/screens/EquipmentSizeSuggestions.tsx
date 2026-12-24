import { useState } from 'react';
import { tr } from '../i18n';

const OTHER = '\u0000other'; // служебное значение пункта «Другой»: совпасть с размером клуба не может

// Staff can leave size blank or retain any existing historical/custom size.
// Есть список размеров: одно поле-список, ручной ввод открывает пункт «Другой». Списка нет: сразу ручной ввод.
// Стиль полей дает обертка `.field` в месте вызова.
export function EquipmentSizeSuggestions({ sizes, value, label, onChange, placeholder }: {
  sizes: readonly string[]; value: string; label: string; onChange: (size: string) => void; placeholder?: string;
}) {
  const [manual, setManual] = useState(false);
  const listed = sizes.length > 0;
  const other = manual || (value !== '' && !sizes.includes(value));
  return <span style={{ display: 'grid', gap: 6, minWidth: 0 }}>
    {listed && <select aria-label={label} value={other ? OTHER : value} onChange={e => {
      const next = e.target.value;
      setManual(next === OTHER);
      onChange(next === OTHER ? '' : next);
    }}>
      <option value="">{tr('Выберите')}</option>
      {sizes.map(size => <option key={size} value={size}>{size}</option>)}
      <option value={OTHER}>{tr('Другой')}</option>
    </select>}
    {(!listed || other) && <input aria-label={listed ? label + ' — ' + tr('Другой') : label} placeholder={placeholder ?? tr('Размер')} value={value} maxLength={40}
      onChange={e => { setManual(true); onChange(e.target.value); }} />}
  </span>;
}
