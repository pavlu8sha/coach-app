import { tr } from '../i18n';
import { errMsg } from './coach';

type RpcError = { code?: string; message?: string };

export function missingPlayerRpc(e: RpcError, rpc: string): boolean {
  const { code, message } = e;
  return code === 'PGRST202' && !!message?.includes(`Could not find the function public.${rpc}(`);
}

export function transferErrorText(e: RpcError): string {
  const { code, message } = e;
  return code === '40001' && message === 'PLAYER_TRANSFER_PREVIEW_STALE'
    ? tr('Группа, оплата или данные ребенка изменились. Проверьте предпросмотр еще раз.')
    : errMsg(e);
}
