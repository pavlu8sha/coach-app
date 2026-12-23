import { afterEach, describe, expect, it, vi } from 'vitest';
import { equipmentWanted, forgetEquipment, rememberEquipment } from './equipmentLink';

// docs/EQUIPMENT_LINK_ACCEPTANCE.md, Э3
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); forgetEquipment(); });

describe('память о ссылке на экипировку', () => {
  it('принадлежит одному пользователю и забывается', () => {
    expect(equipmentWanted('a')).toBe(false);
    rememberEquipment('a');
    expect(equipmentWanted('a')).toBe(true);
    expect(equipmentWanted('b')).toBe(false);
    forgetEquipment();
    expect(equipmentWanted('a')).toBe(false);
  });
  it('живет 30 дней', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    rememberEquipment('a');
    vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
    expect(equipmentWanted('a')).toBe(true);
    vi.setSystemTime(new Date('2027-01-01T10:00:00Z'));
    expect(equipmentWanted('a')).toBe(false);
  });
  it('испорченная запись не мешает', () => {
    localStorage.setItem('ks.openEquipment', '{');
    expect(equipmentWanted('a')).toBe(false);
  });
  it('без хранилища работает до закрытия приложения', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('нет хранилища'); });
    rememberEquipment('a');
    expect(equipmentWanted('a')).toBe(true);
  });
});
