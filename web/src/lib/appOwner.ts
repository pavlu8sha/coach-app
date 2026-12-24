import { supabase } from './supabase';
import { inTelegram } from './telegram';
import { launchedInSharedBot } from './tgUsername';

// Админка владельца приложения (0450, docs/APP_OWNER_ADMIN_ACCEPTANCE.md). Право решает база, открытый бот — tg-auth по подписи Telegram.
/** Показать админку вместо приложения клуба: право есть и открыт общий бот. Любой сбой — обычное приложение (В5). */
export async function showAppOwnerAdmin(): Promise<boolean> {
  if (!inTelegram()) return false;
  try {
    const r = await supabase.rpc('app_owner_me');
    return !r.error && r.data === true && await launchedInSharedBot();
  } catch {
    return false;
  }
}
