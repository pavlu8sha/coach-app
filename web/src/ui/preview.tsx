// Превью UI-kit для согласования с дизайнером и PM (npm run dev → /ui-preview.html). Данные выдуманные.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './tokens.css';
import './kit.css';
import { EmptyState, ListRow, Pill, SearchInput, Segmented, SkeletonRows, SwitchRow } from './components';
import { tr } from '../i18n';

function Preview() {
  const [tab, setTab] = useState<'child' | 'schedule'>('child');
  const [q, setQ] = useState('');
  const [only, setOnly] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  document.documentElement.setAttribute('data-theme', theme);
  document.body.style.background = 'var(--ks-bg)';
  return (
    <main className="ks-page">
      <h1 className="ks-h1">UI-kit Mini App</h1>
      <Segmented mode="filter" label={tr('Тема превью')} value={theme} onChange={setTheme} items={[{ value: 'light', label: tr('Светлая') }, { value: 'dark', label: tr('Темная') }]} />
      <Segmented mode="filter" label={tr('Разделы')} value={tab} onChange={setTab} items={[{ value: 'child', label: tr('Ребенок') }, { value: 'schedule', label: tr('Расписание') }]} />
      <SearchInput label={tr('Поиск ребенка')} placeholder={tr('Поиск: ФИ')} value={q} onChange={setQ} />
      <div style={{ height: 8 }} />
      <SwitchRow id="only" label={tr('Только не оплатившие')} checked={only} onChange={setOnly} />
      <p className="ks-label">{tr('Строки списка')}</p>
      <ListRow avatar="Amodeo Nolan" title="Amodeo Nolan" sub={['U10-B', tr('KS-0002 · р. 05.09.2016')]} end={<Pill tone="success" dot>{tr('Оплачено')}</Pill>} onClick={() => {}} />
      <ListRow avatar="Shevchukovskiy Aleksandr Konstantinovich" title="Shevchukovskiy Aleksandr Konstantinovich" sub={[tr('Ortachala U12 + Индивидуальные')]} end={<Pill tone="danger" dot>{tr('Не оплачено')}</Pill>} onClick={() => {}} />
      <ListRow avatar="Andreev Boris" title="Andreev Boris" sub={['U7-A']} end={<Pill tone="warning">{tr('Частично')}</Pill>} />
      <p className="ks-label">{tr('Пилюли')}</p>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <Pill tone="success" dot>{tr('Оплачено')}</Pill>
        <Pill tone="danger" dot>{tr('Не оплачено')}</Pill>
        <Pill tone="warning">{tr('Частично')}</Pill>
        <Pill tone="primary">{tr('12 баллов')}</Pill>
        <Pill>{tr('Пауза')}</Pill>
      </div>
      <p className="ks-label">{tr('Загрузка')}</p>
      <SkeletonRows count={2} />
      <p className="ks-label">{tr('Пустое состояние и ошибка')}</p>
      <div className="ks-card">
        <EmptyState icon="search" title={tr('Ничего не найдено')} text={tr('Попробуйте изменить запрос.')} action={{ label: tr('Сбросить'), run: () => setQ('') }} />
      </div>
      <div className="ks-card">
        <EmptyState icon="alert" title={tr('Не удалось загрузить данные')} text={tr('Проверьте соединение и попробуйте еще раз.')} action={{ label: tr('Повторить'), run: () => {} }} />
      </div>
      <button type="button" className="ks-btn">{tr('Основная кнопка')}</button>
      <div style={{ height: 8 }} />
      <button type="button" className="ks-btn secondary">{tr('Второстепенная')}</button>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
