import { mountPublicCard } from './publicCard';

// Точка входа публичной страницы карточки (card.html). Без Telegram, без сервис-воркера, без хранения данных.
const root = document.getElementById('root');
if (root) mountPublicCard(root, window.location.pathname, window.location.hash);
