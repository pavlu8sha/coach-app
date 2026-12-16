# #887: numeric fee handling (partial)

- Draft creation and editing accept null/empty (no fee) and zero as before; finite nonnegative amounts round to cents before storage or comparison. Overflow at the rounded boundary and malformed values use the same readable error. No data cleanup.
- After-start assignment keeps the separate positive-only amount rule, existing roles and locks; rejects overflow even when only the rounded value overflows. Partial, fully reversed, paid and discounted rows remain protected by their existing financial history.
- The after-start field reads either decimal separator without stripping its meaning, rejects excess precision instead of silently rewriting input, and confirms exactly the amount sent.
- No new provenance for manually adjusted rows. Device-vs-server status display is separate; the server remains authoritative for write eligibility.

При отказе сервера отрицательная сумма сохраняет прежнее сообщение «Сумма взноса не может быть отрицательной».
Нечисловое значение, бесконечность или переполнение получают «Укажите корректную сумму взноса.», без текста SQL.
