# #700 PR-1: one transaction for individual and extra attendance

- Only the multi-player individual/goalkeeper/extra attendance screen. Existing single-player admin actions and group attendance (including historical excused marks in #1121) keep their rules and entry points.
- Snapshot and batch use existing admin/coach roles, the actor's club (legacy unassigned actor only when one club is unambiguous), the existing session's write date/cancellation policy, and the existing mark setters/point triggers. No payments, cohort changes, imports, or historical mark rewrites.
- The batch locks the session and selected rows, verifies every selected booking and server-owned mark version, then saves the entire group in one transaction. Reusing a version after any edit, including A→B→A or rebooking, cannot write again. No-op changes do not fire the old setters.
- A loss of response/conflict always reads the current server roster before any retry. An exact read match confirms the visible state rather than attributing a write blindly; conflicts show fresh marks, and a read failure allows checking only. Do not retry writes automatically.
- Single-player older screens remain single-change operations. Match fees are separate PR-2. No real data or production deployment from this work.
