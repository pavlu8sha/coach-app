import { supabase } from './supabase';
import { clubColorError } from '../ui/clubTheme';

// Exact contract: docs/acceptance/app-club-color-0485.md (#1644 / 0485).
export type PlatformColorSnapshot = { clubId: string; color: string | null; revision: number };
export type PlatformColorAction = { clubId: string; color: string | null; expectedRevision: number };
export type PlatformColorReceipt = PlatformColorSnapshot & { changed: boolean };
export interface PlatformColorPort {
  list(): Promise<PlatformColorSnapshot[]>;
  read(clubId: string): Promise<PlatformColorSnapshot>;
  write(input: PlatformColorAction): Promise<PlatformColorReceipt>;
}
export type PlatformColorFault = 'forbidden' | 'missing-club' | 'bad-color' | 'light' | 'revision' | 'conflict' | 'unavailable' | 'unknown';
export class PlatformColorError extends Error {
  constructor(readonly kind: PlatformColorFault) { super(kind); }
}
export function platformColorFault(error: unknown): PlatformColorFault {
  if (error instanceof PlatformColorError) return error.kind;
  const { code, message } = (error && typeof error === 'object' ? error : {}) as { code?: unknown; message?: unknown };
  if (code === '42501' && message === 'forbidden') return 'forbidden';
  if (code === 'P0002' && message === 'club not found') return 'missing-club';
  if (code === 'PGRST202') return 'unavailable';
  if (code === '55000' && message === 'conflict') return 'conflict';
  if (code === '22023') {
    if (message === 'bad color') return 'bad-color';
    if (message === 'color too light') return 'light';
    if (message === 'revision required') return 'revision';
  }
  return 'unknown';
}
const unknown = () => new PlatformColorError('unknown');
const validRevision = (r: unknown): r is number => typeof r === 'number' && Number.isSafeInteger(r) && r >= 0;
const validColor = (c: unknown): c is string | null => c === null || typeof c === 'string' && /^#[0-9a-f]{6}$/.test(c);
export function validatePlatformSnapshot(clubId: string, data: unknown): PlatformColorSnapshot {
  const row = (data && typeof data === 'object' ? data : {}) as Partial<PlatformColorSnapshot>;
  if (!row.clubId || row.clubId !== clubId || !validColor(row.color) || !validRevision(row.revision)) throw unknown();
  return { clubId: row.clubId, color: row.color, revision: row.revision };
}
function parseRow(data: unknown): PlatformColorSnapshot {
  const row = (data && typeof data === 'object' ? data : {}) as { club_id?: unknown; color?: unknown; revision?: unknown };
  if (typeof row.club_id !== 'string' || !row.club_id) throw unknown();
  return validatePlatformSnapshot(row.club_id, { clubId: row.club_id, color: row.color, revision: row.revision });
}
function parseList(data: unknown): PlatformColorSnapshot[] {
  if (!Array.isArray(data)) throw unknown();
  const rows = data.map(parseRow);
  if (new Set(rows.map(row => row.clubId)).size !== rows.length) throw unknown();
  return rows;
}
export function validatePlatformReceipt(action: PlatformColorAction, receipt: unknown): PlatformColorReceipt {
  const row = validatePlatformSnapshot(action.clubId, receipt);
  const changed = (receipt as Partial<PlatformColorReceipt>).changed;
  if (typeof changed !== 'boolean' || row.color !== action.color) throw unknown();
  return { ...row, changed };
}
export const platformClubColorPort: PlatformColorPort = {
  async list() {
    const { data, error } = await supabase.rpc('app_club_colors');
    if (error) throw new PlatformColorError(platformColorFault(error));
    return parseList(data);
  },
  async read(clubId) {
    const { data, error } = await supabase.rpc('app_club_colors', { p_club: clubId });
    if (error) throw new PlatformColorError(platformColorFault(error));
    const rows = parseList(data);
    if (rows.length !== 1) throw unknown();
    return validatePlatformSnapshot(clubId, rows[0]);
  },
  async write(action) {
    if (!validRevision(action.expectedRevision)) throw new PlatformColorError('revision');
    if (action.color !== null && (!validColor(action.color) || clubColorError(action.color))) throw new PlatformColorError('bad-color');
    const { data, error } = await supabase.rpc('app_club_color_set', { p_club: action.clubId, p_color: action.color, p_revision: action.expectedRevision });
    if (error) throw new PlatformColorError(platformColorFault(error));
    return validatePlatformReceipt(action, { ...parseRow(data), changed: data?.changed });
  },
};
