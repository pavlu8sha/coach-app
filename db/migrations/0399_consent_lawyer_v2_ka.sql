-- 0399: версии согласия на грузинском: lawyer-2026-11-v2-ka (перевод текста lawyer-2026-11-v2) и club-2026-12-v1-ka
-- (шаблон для других клубов, как club-2026-12-v1-en из 0387). Текст: web/src/lib/consent.ts, public/privacy.html.
-- Условия: docs/I18N_KA_ACCEPTANCE.md.
-- Без этих строк база отклоняет запрос на привязку из приложения на грузинском языке ('consent required').
-- coach_contacts = true, как у русских и английских версий тех же текстов.
-- Прежние версии не меняются. Повторное применение после отката (db/ops/rollback-0399-consent-lawyer-v2-ka.sql
-- ставит active = false и строки не удаляет) снова открывает версии, поэтому do update, а не do nothing.

insert into consent_versions (version, coach_contacts) values
  ('lawyer-2026-11-v2-ka', true),
  ('club-2026-12-v1-ka', true)
on conflict (version) do update set active = true, coach_contacts = true;
