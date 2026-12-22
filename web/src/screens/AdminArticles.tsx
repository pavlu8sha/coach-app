import { SectionTabs } from '../ui/SectionTabs';
import { useEffect, useState } from 'react';
import { fallbackError } from '../lib/userError';
import { articleDate, AUDIENCE_LABEL, safeHttpUrl, SECTION_LABEL, STATUS_LABEL, type ArticleSection, type ClubArticle } from '../lib/articles';
import { supabase } from '../lib/supabase';
import ArticleEditor, { type ArticleDraft } from '../ui/ArticleEditor';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { useNav, useNavState } from '../nav';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

const TEMPLATES = [tr('Цели и принципы клуба'), tr('Правила клуба'), tr('Правила посещения'), tr('Полезная информация')];
const NOT_INSTALLED = tr('Раздел еще не установлен в базе (миграции 0111, 0113 и 0114).');

const errText = (message: string) =>
  message.includes('forbidden') ? tr('Нет прав: материалы клуба может изменять только администратор.')
  : message.includes('bad url') ? tr('Ссылка должна начинаться с http:// или https:// и не содержать пробелов.')
  : message.includes('bad article') ? tr('Чтобы опубликовать материал, добавьте текст.')
  : message.includes('bad title') ? tr('Нужен заголовок до 200 символов.')
  : message.includes('bad body') ? tr('Текст слишком длинный.')
  : message.includes('bad order') ? tr('Порядок должен быть целым числом от −1000 до 10000.')
  : message.includes('bad link label') ? tr('Подпись ссылки слишком длинная.')
  : message.includes('slug busy') ? tr('Этот код страницы уже занят.')
  : message.includes('Could not find the function') || message.includes('club_article_save') ? NOT_INSTALLED
  : tr('Не удалось сохранить.');

const loadErr = (message: string) =>
  message.includes('club_articles') || message.includes('Could not find') ? NOT_INSTALLED : fallbackError(message);

// Управление материалами клуба (#236): редактирует только администратор, тренеры раздел не ведут.
// Права все равно проверяет база; здесь только не показываем заведомо недоступное редактирование.
export default function AdminArticles() {
  const [rows, setRows] = useState<ClubArticle[] | null>(null);
  const [isAdmin, setAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nav = useNav();
  // редактор — запись стека: «Назад» и системная кнопка закрывают его, список остается на прежнем месте
  const editId = nav.top.screen === 'edit' ? nav.top.params.id : null;
  const editing: ClubArticle | 'new' | null = editId === 'new' ? 'new' : (editId ? (rows?.find(a => a.id === editId) ?? null) : null);
  const [newTitle, setNewTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [section, setSection] = useNavState<ArticleSection>('aa.section', 'article', { entry: 0, persist: { kind: 'enum', values: ['article', 'news', 'tournaments'] } });

  useEffect(() => {
    let alive = true;
    setRows(null);
    setError(null);
    void (async () => {
      const user = await supabase.auth.getUser();
      const uid = user.data.user?.id ?? null;
      if (!alive) return;
      if (uid) {
        const u = await supabase.from('users').select('is_admin').eq('id', uid).maybeSingle();
        if (!alive) return;
        setAdmin(Boolean((u.data as { is_admin?: boolean } | null)?.is_admin));
      }
      const r = await supabase.from('club_articles').select('*').order('sort_order').order('updated_at', { ascending: false });
      if (!alive) return;
      if (r.error) setError(loadErr(r.error.message));
      else setRows((r.data ?? []) as ClubArticle[]);
    })();
    return () => { alive = false; };
  }, [reload]);

  const startNew = (title = '') => {
    if (!isAdmin) return;
    setNewTitle(title);
    nav.push('edit', { id: 'new' });
    setEditorError(null);
    setMsg(null);
  };
  const startEdit = (article: ClubArticle) => {
    if (!isAdmin) return;
    nav.push('edit', { id: article.id });
    setEditorError(null);
    setMsg(null);
  };
  const cancel = () => {
    nav.back();
    setNewTitle('');
    setEditorError(null);
  };

  const save = async (draft: ArticleDraft) => {
    if (!isAdmin) return;
    const link = safeHttpUrl(draft.linkUrl);
    const current = editing === 'new' ? null : editing;
    setBusy(true);
    setEditorError(null);
    const r = await supabase.rpc('club_article_save', {
      p_id: current?.id ?? null,
      p_title: draft.title,
      p_body: draft.body,
      p_audience: draft.audience,
      p_status: draft.status,
      p_sort_order: draft.sortOrder,
      p_link_url: link,
      p_link_label: link ? draft.linkLabel : null,
      p_slug: current?.slug ?? null,
      p_section: current?.section ?? section,
    });
    setBusy(false);
    if (r.error) {
      setEditorError(errText(r.error.message));
      return;
    }
    nav.back();
    setNewTitle('');
    setMsg(tr('Сохранено.'));
    setReload(n => n + 1);
  };

  if (editId && !editing) return <Loading title={tr('Материалы клуба')} rows={4} avatar={false} card />;
  if (editing) {
    const initial = editing === 'new' ? { title: newTitle, status: 'draft' as const } : editing;
    return (
      <main className="page">
        <BackNav onBack={cancel} managed />
        <h1>{editing === 'new' ? tr('Новый материал') : tr('Редактирование материала')}</h1>
        <ArticleEditor initial={initial} busy={busy} error={editorError} onSave={d => void save(d)} onCancel={cancel} />
      </main>
    );
  }

  if (rows === null && !error) return <Loading title={tr('Материалы клуба')} rows={4} avatar={false} card />;
  if (error) return <Failure title={tr('Не удалось загрузить материалы')} text={error} onRetry={() => setReload(n => n + 1)} />;

  const shown = (rows ?? []).filter(a => (a.section ?? 'article') === section);

  return (
    <main className="page">
      <h1>{tr('Материалы клуба')}</h1>
      <p className="muted">{tr('Цели, правила и полезная информация. Статью видит выбранная аудитория; черновики — только администратор.')}</p>
      {msg && <p className="ks-ok" role="status">{msg}</p>}
      <SectionTabs
        label={tr('Раздел')}
        value={section}
        onChange={setSection}
        items={(['article', 'news', 'tournaments'] as ArticleSection[]).map(v => ({ value: v, label: SECTION_LABEL[v] }))}
      >
        {isAdmin && <button type="button" className="ks-btn" onClick={() => startNew()}>{section === 'news' ? tr('Создать публикацию') : section === 'tournaments' ? tr('Создать текст') : tr('Создать статью')}</button>}
        {rows && shown.length === 0 ? (
          <>
            <EmptyState icon="box" title={tr('Пока нет материалов')} text={isAdmin ? tr('Создайте черновик и заполните текст. Официальные правила и факты публикуйте только после подтверждения владельцем.') : tr('Материалов пока нет.')} />
            {isAdmin && section === 'article' && (
              <>
                <p className="ks-label">{tr('Пустые шаблоны')}</p>
                {TEMPLATES.map(t => <ListRow key={t} title={t} sub={[tr('Черновик без текста')]} onClick={() => startNew(t)} />)}
              </>
            )}
          </>
        ) : (
          shown.map(a => {
            const editable = isAdmin;
            return (
              <ListRow
                key={a.id}
                title={a.title}
                sub={[
                  `${AUDIENCE_LABEL[a.audience]} · ${a.author_name}`,
                  editable ? tr('Обновлено {x}', { x: articleDate(a.updated_at) }) : tr('Изменить может только администратор'),
                ]}
                end={<Pill tone={a.status === 'published' ? 'success' : 'neutral'}>{STATUS_LABEL[a.status]}</Pill>}
                onClick={editable ? () => startEdit(a) : undefined}
              />
            );
          })
        )}
      </SectionTabs>
    </main>
  );
}
