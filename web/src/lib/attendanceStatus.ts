// Сохраняем исходный код старых записей при записи в БД, но в интерфейсе это обычный пропуск.
export function attendanceStatus(status: 'present' | 'absent' | 'excused' | 'unmarked') {
  return status === 'excused' ? 'absent' : status;
}
