# #887: numeric fee handling (partial)

- Draft creation and editing accept null/empty (no fee) and zero as before; finite nonnegative amounts round to cents before storage or comparison. Overflow at the rounded boundary and malformed values use the same readable error. No data cleanup.
- After-start assignment keeps the separate positive-only amount rule, existing roles and locks; rejects overflow even when only the rounded value overflows. Partial, fully reversed, paid and discounted rows remain protected by their existing financial history.
- The after-start field reads either decimal separator without stripping its meaning, rejects excess precision instead of silently rewriting input, and confirms exactly the amount sent.
- No new provenance for manually adjusted rows. Device-vs-server status display is separate; the server remains authoritative for write eligibility.

При отказе сервера отрицательная сумма сохраняет прежнее сообщение «Сумма взноса не может быть отрицательной».
Нечисловое значение, бесконечность или переполнение получают «Укажите корректную сумму взноса.», без текста SQL.

## Запятая при наборе суммы

Поля «Взнос с игрока» (матч до начала, новое событие), «Сумма к оплате» (скидка) и «Сумма с каждого» (оплата взноса) раньше выбрасывали запятую: «12,5» превращалось в 125.

- Запятая становится точкой прямо в поле: «12,5» видно как «12.5» и уходит на сервер как 12.5.
- В поле остаются цифры, одна точка и не больше двух цифр после нее. Лишнее видно сразу, до сохранения.
- Правила сервера, права и уже записанные суммы не меняются.

Тест: `web/src/screens/EventFeesComma.test.tsx`.
