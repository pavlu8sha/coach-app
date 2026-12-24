import { tr } from '../i18n';

// Staff can leave size blank or retain any existing historical/custom size.
// Explicit native selection (including iOS) uses the same current sizes as the family selector.
export function EquipmentSizeSuggestions({ sizes, value, label, onChange, placeholder }: {
  sizes: readonly string[]; value: string; label: string; onChange: (size: string) => void; placeholder?: string;
}) {
  return <span style={{ display: 'grid', gap: 6, minWidth: 0 }}>
    {sizes.length > 0 && <select aria-label={label + ' — ' + tr('Выберите')} value={sizes.includes(value) ? value : ''} onChange={e => onChange(e.target.value)}>
      <option value="">{tr('Выберите')}</option>
      {sizes.map(size => <option key={size} value={size}>{size}</option>)}
    </select>}
    <input aria-label={label} placeholder={placeholder ?? tr('Размер')} value={value} maxLength={40} onChange={e => onChange(e.target.value)} />
  </span>;
}
