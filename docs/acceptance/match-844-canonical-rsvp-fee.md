# #844: canonical fee for ordinary RSVP matches

- Ordinary match with confirmation: non-legacy lifecycle or an existing invitation. The canonical amount is matches.fee, set only through the existing match details / authorized after-start workflow.
- Generic match_set_fee refuses those matches and explains where to edit. Generic match_fee_add ignores the amount from the client and takes the locked current fee; an empty/zero canonical amount or draft/cancelled status creates no obligation.
- Ordinary legacy matches without invitations keep their existing client amount, row filters and payment safeguards. Club/role authorization, reductions, payment/reversal, historical differences and existing invitation/participation selection are not changed.
- Competition guest fees remain on the separate #998 path, including its existing guards. Retain the match-lock then player-sorted fee lock protocol inherited from #878/#998.
- Tests use synthetic fixtures only, including a legacy imported row with an invitation as a defensive recognition check. No data backfill, payment changes, normalization or production actions.
