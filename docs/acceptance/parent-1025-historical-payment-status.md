# #1025 PR-2: historical paid status in parent payments

- Parent «Оплата» distinguishes money observed in journals from an older paid status in match, tournament, individual, extra, guest visit and own paid visit obligations.
- Keep existing obligation amounts, net debt, consent, active-player and club configuration gates. No data backfill and no changes to journals, refunds or legacy calculations.
- A match/tournament paid flag with no journal and technical import credit are historical, not confirmed. Negative entries linked to an import reverse its historical credit, not real money. Mixed real and historical rows show each amount separately without inventing date/method.
- For individual/extra/visit/own_visit, positive paid values without any matching cash-journal operation are historical; if there is a journal, only journal net is confirmed. A free closure or fully returned payment cannot create historical money merely by ending at zero.
- Deployment: run the additive read RPC before the frontend. The old client keeps using unchanged parent_dues(). The new projection preserves payment display for unrelated services (equipment, camps, club events); when it is unavailable, the normal debt-loading error is shown.
- PR-3 remains open: detailed transaction history and opening balances; complete classification of equipment is separate.
