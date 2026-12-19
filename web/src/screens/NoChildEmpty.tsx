import { dirtyGuard, useNavStore } from '../nav';
import { currentUserId } from '../lib/auth';
import { loadMyLinkRequests, type LinkReq } from '../lib/linkRequests';
import { EmptyState } from '../ui/components';
import { tr } from '../i18n';

// Пустое расписание и календарь родителя без привязанного ребенка (#730): понятный следующий шаг вместо текста без действия.
// Состояние берется из своих запросов на привязку (my_link_requests, 0217), как на экране «Ребенок»; приоритет тот же, что в LinkOnboarding.
export type NoChildLink = 'none' | 'pending' | 'approved' | 'rejected' | 'unknown';

export function noChildLink(reqs: LinkReq[] | null): NoChildLink {
  if (!reqs) return 'unknown';
  if (reqs.some(r => r.status === 'pending')) return 'pending';
  if (reqs.some(r => r.status === 'approved')) return 'approved';
  if (reqs.some(r => r.status === 'rejected')) return 'rejected';
  return 'none';
}

/** Состояние привязки для пустого экрана. Ошибка сессии или запроса — 'unknown': не предлагаем отправку, не зная, есть ли ожидающий запрос. */
export async function loadNoChildLink(): Promise<NoChildLink> {
  try {
    const who = await currentUserId();
    if (who.error !== undefined) return 'unknown';
    const r = await loadMyLinkRequests(who.id);
    return r.error ? 'unknown' : noChildLink(r.reqs);
  } catch {
    return 'unknown';
  }
}

const TEXT: Record<'schedule' | 'calendar', { none: string; pending: string; unknown: string }> = {
  schedule: {
    none: tr('Расписание появится, когда администратор клуба подтвердит, что это ваш ребенок.'),
    pending: tr('Расписание появится, когда администратор клуба подтвердит запрос. Отправлять запрос еще раз не нужно.'),
    unknown: tr('Расписание появится, когда администратор подтвердит связь с ребенком.'),
  },
  calendar: {
    none: tr('Календарь появится, когда администратор клуба подтвердит, что это ваш ребенок.'),
    pending: tr('Календарь появится, когда администратор клуба подтвердит запрос. Отправлять запрос еще раз не нужно.'),
    unknown: tr('Календарь появится после подтверждения связи с ребенком.'),
  },
};

/** Переход в раздел «Ребенок» родителя, при необходимости сразу на вложенный экран (поиск или статусы запросов). */
function useOpenChild() {
  const store = useNavStore();
  return (screen?: 'hm.link' | 'hm.status') => dirtyGuard.leave(() => {
    const root = 'home';
    const entries = store.entries(root);
    // Оставляем только подходящую ветку. Иначе прежние «Мои заявки» или политика перекрывают цель.
    // Поиск под статусом сохраняем: «Назад» вернет к его черновику, а не на другой экран.
    const hasSearch = entries[1]?.screen === 'hm.link';
    const parentDepth = screen === 'hm.status' && hasSearch ? 2 : 1;
    const keepTarget = screen !== undefined && entries[parentDepth]?.screen === screen;
    const depth = parentDepth + (keepTarget ? 1 : 0);
    for (let i = entries.length; i > depth; i--) store.back(root);
    if (screen && !keepTarget) store.push(root, { screen });
    store.selectRoot(root);
  });
}

export default function NoChildEmpty({ state, scope }: { state: NoChildLink; scope: 'schedule' | 'calendar' }) {
  const open = useOpenChild();
  const t = TEXT[scope];
  const find = { label: tr('Найти ребенка'), run: () => open('hm.link') };
  const toChild = { label: tr('Открыть раздел «Ребенок»'), run: () => open() };
  if (state === 'pending') return <EmptyState icon="calendar" title={tr('Запрос отправлен')} text={t.pending} action={{ label: tr('Статус запроса'), run: () => open('hm.status') }} />;
  if (state === 'approved') return <EmptyState icon="calendar" title={tr('Ребенок пока не отображается')} text={tr('Запрос подтвержден, но профиль ребенка пока не загрузился. В разделе «Ребенок» можно проверить снова.')} action={toChild} />;
  if (state === 'rejected') return <EmptyState icon="calendar" title={tr('Подключите профиль ребенка')} text={tr('Прошлый запрос был отклонен. Можно найти ребенка снова или написать администратору клуба.')} action={find} />;
  if (state === 'none') return <EmptyState icon="calendar" title={tr('Подключите профиль ребенка')} text={t.none} action={find} />;
  return <EmptyState icon="box" title={tr('Пока пусто')} text={t.unknown} action={toChild} />;
}
