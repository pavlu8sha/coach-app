import { useEffect, useState } from 'react';
import { allowedAudiences, articleDate, articleExcerpt, safeHttpUrl, SECTION_EMPTY, SECTION_HINT, SECTION_LABEL, type ArticleSection, type ClubArticle } from '../lib/articles';
import { useNav, useSubEntry } from '../nav';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow } from '../ui/components';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { errMsg } from '../lib/coach';
import { tr } from '../i18n';

// Список в памяти до закрытия приложения: повторное открытие раздела показывает его сразу и обновляет тихо, без мигания скелетона.
const cache = new Map<string, ClubArticle[]>();
export const resetArticlesCache = () => cache.clear();

// Чтение статей клуба (#236). Права и аудиторию проверяет база; здесь дополнительно
// выбираются только опубликованные материалы своей аудитории, чтобы экран не зависел от RLS.
export default function ClubArticles({ role, onBack, section = 'article' }: { role: 'guest' | 'parent'; onBack: () => void; section?: ArticleSection }) {
  const key = `${role}|${section}`;
  const [rows, setRows] = useState<ClubArticle[] | null>(cache.get(key) ?? null);
  // Ошибка относится к своему ключу (роль|раздел): сбой одного раздела не показывается в другом
  const [failure, setFailure] = useState<{ key: string; msg: string } | null>(null);
  const error = failure?.key === key ? failure.msg : null;
  const [refreshing, setRefreshing] = useState(false); // идет запрос: повтор отключен, второй запрос не создается
  const nav = useNav();
  const openId = useSubEntry('ca.article')?.params.id; // открытая статья — запись стека
  const open = openId ? rows?.find(a => a.id === openId) ?? null : null;
  const [reload, setReload] = useState(0);
  const [slow, setSlow] = useState(false); // скелетон только если загрузка дольше 300 мс: быстрый ответ не мигает
  useEffect(() => {
    setSlow(false);
    if (rows !== null) return;
    const t = setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(t);
  }, [rows, key]);

  useEffect(() => {
    let alive = true;
    setRows(cache.get(key) ?? null);
    setRefreshing(true);
    void (async () => {
      const r = await supabase
        .from('club_articles')
        .select('*')
        .eq('status', 'published')
        .eq('section', section)
        .in('audience', allowedAudiences(role))
        .order('sort_order')
        .order('published_at', { ascending: false });
      if (!alive) return;
      setRefreshing(false);
      if (r.error) setFailure({ key, msg: errMsg(r.error) });
      else {
        const list = (r.data ?? []) as ClubArticle[];
        cache.set(key, list);
        setRows(list);
        setFailure(null);
      }
    })();
    return () => { alive = false; };
  }, [role, section, key, reload]);

  if (open) {
    const link = safeHttpUrl(open.link_url);
    return (
      <main className="page">
        <BackNav onBack={() => nav.back()} managed />
        <article className="ks-card">
          <h1>{open.title}</h1>
          <p className="muted">
            {open.author_name}
            {open.editor_name && open.editor_name !== open.author_name ? tr(' · редактор: {editor_name}', { editor_name: open.editor_name }) : ''}
            {' · '}
            {articleDate(open.published_at ?? open.updated_at)}
          </p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{open.body}</p>
          {link && (
            <a className="ks-btn secondary" href={link} target="_blank" rel="noreferrer noopener">
              {open.link_label?.trim() || tr('Открыть ссылку')}
            </a>
          )}
        </article>
      </main>
    );
  }

  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{section === 'article' ? tr('Материалы клуба') : SECTION_LABEL[section]}</h1>
      <p className="muted">{SECTION_HINT[section]}</p>
      {error && rows !== null && (
        // обновление не удалось, но список уже есть: показываем его и неблокирующее предупреждение (#736), без технического текста
        <div className="ks-card" role="alert">
          <b>{tr('Не удалось обновить материалы')}</b>
          <p className="muted note">{tr('Показан сохраненный список, он мог устареть.')}</p>
          <button type="button" className="ks-btn secondary" disabled={refreshing} onClick={() => setReload(n => n + 1)}>
            {refreshing ? tr('Обновляю…') : tr('Повторить')}
          </button>
        </div>
      )}
      {rows === null && !error ? (
        slow ? <Loading rows={4} card /> : null
      ) : error && rows === null ? (
        <Failure embedded title={tr('Не удалось загрузить материалы')} text={error} onRetry={() => { setFailure(null); setReload(n => n + 1); }} />
      ) : rows && rows.length === 0 ? (
        <EmptyState icon="box" title={section === 'article' ? tr('Материалы скоро появятся') : tr('Пока пусто')} text={SECTION_EMPTY[section]} />
      ) : (
        rows?.map(a => {
          const excerpt = articleExcerpt(a.body);
          return (
            <ListRow
              key={a.id}
              title={a.title}
              sub={excerpt ? [excerpt] : undefined}
              end={<span className="muted" style={{ fontSize: 12 }}>{articleDate(a.published_at ?? a.updated_at)}</span>}
              onClick={() => nav.push('ca.article', { id: a.id })}
            />
          );
        })
      )}
    </main>
  );
}
