// Calendar-month display helpers. Preserve the existing device-local Date and Russian month formatting semantics.
export const monthIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
export const monthName = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString('ru', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const nextMonth = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  return monthIso(new Date(y, m, 1));
};
