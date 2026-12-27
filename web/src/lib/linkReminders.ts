import { supabase } from './supabase';

// Напоминание родителю о привязке ребенка (0441, docs/LINK_REMINDER_ACCEPTANCE.md). Все проверки повторяет база.
const BLOCKS = ['linked', 'no_consent', 'pending', 'notifications_off', 'bot_closed', 'recent'] as const;
export type ReminderBlock = typeof BLOCKS[number];
const STATES = ['pending', 'sent', 'failed', 'skipped'] as const;
export interface LinkReminder { block: ReminderBlock | null; last_state: typeof STATES[number] | null }
export interface LinkReminders { text: string; parents: Map<string, LinkReminder> }

const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const block = (x: unknown): x is ReminderBlock | null => x === null || BLOCKS.includes(x as ReminderBlock);
const state = (x: unknown): x is LinkReminder['last_state'] => x === null || STATES.includes(x as never);

/** null: функций в базе еще нет (0441 не применена); 'error': список не загрузился или непонятен, кнопок не показываем. */
export async function loadLinkReminders(): Promise<LinkReminders | 'error' | null> {
  try {
    const { data, error } = await supabase.rpc('link_reminder_list');
    if (error) return error.code === 'PGRST202' ? null : 'error';
    if (!obj(data) || typeof data.text !== 'string' || !data.text || !Array.isArray(data.parents)) return 'error';
    const parents = new Map<string, LinkReminder>();
    for (const p of data.parents as unknown[]) {
      if (!obj(p) || typeof p.user_id !== 'string' || !block(p.block) || !state(p.last_state)) return 'error';
      parents.set(p.user_id, { block: p.block, last_state: p.last_state });
    }
    return { text: data.text, parents };
  } catch {
    return 'error';
  }
}

export async function sendLinkReminder(user: string, request: string): Promise<{ sent: boolean; block: ReminderBlock | null }> {
  const { data, error } = await supabase.rpc('link_reminder_send', { p_user: user, p_request: request });
  if (error) throw error;
  if (!obj(data) || typeof data.sent !== 'boolean' || !block(data.block)) throw new Error('bad response');
  return { sent: data.sent, block: data.block };
}
