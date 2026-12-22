-- 0392: версия согласия lawyer-2026-11-v2-ka (грузинский перевод текста lawyer-2026-11-v2). Текст: web/src/lib/consent.ts, public/privacy.html.
-- Условия: docs/I18N_KA_ACCEPTANCE.md.
-- Без этой строки база отклоняет запрос на привязку из приложения на грузинском языке ('consent required').
-- coach_contacts = true, как у lawyer-2026-11-v2 и lawyer-2026-11-v2-en (тот же текст на другом языке).
-- Прежние версии не меняются. Повторное применение после отката (db/ops/rollback-0392-consent-lawyer-v2-ka.sql
-- ставит active = false и строку не удаляет) снова открывает версию, поэтому do update, а не do nothing.

insert into consent_versions (version, coach_contacts) values
  ('lawyer-2026-11-v2-ka', true)
on conflict (version) do update set active = true, coach_contacts = true;
