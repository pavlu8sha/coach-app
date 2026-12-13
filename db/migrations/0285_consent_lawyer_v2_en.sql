-- 0285: версии согласия lawyer-2026-11-v2 (русский текст правил без буквы «е с точками», по смыслу не менялся)
-- и lawyer-2026-11-v2-en (английский перевод того же текста). Тексты: web/src/lib/consent.ts, public/privacy.html.
-- Условия: docs/CONSENT_EN_ACCEPTANCE.md.
-- Без этих строк база отклоняет запрос на привязку из нового приложения ('consent required').
-- coach_contacts = true, как у lawyer-2026-11-v1 (решение Павла 2026-11-02 к тому же тексту).
-- Прежние версии (в том числе lawyer-2026-11-v1) не отключаются: приложение, открытое до обновления, продолжает работать,
-- а уже данные согласия остаются действующими и повторно не запрашиваются (ни одна функция не сверяет версию связи с последней).
-- Повторное применение после отката (db/ops/rollback-0285-consent-lawyer-v2-en.sql ставит active = false и строки не удаляет)
-- снова открывает обе версии и восстанавливает coach_contacts, поэтому здесь do update, а не do nothing.
-- Новая модель согласий (consent_doc_versions) не меняется: текущая версия data_processing остается прежней.

insert into consent_versions (version, coach_contacts) values
  ('lawyer-2026-11-v2', true),
  ('lawyer-2026-11-v2-en', true)
on conflict (version) do update set active = true, coach_contacts = true;
