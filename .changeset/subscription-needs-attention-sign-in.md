---
'manifest': patch
---

Show "needs attention" only for accounts that need a new sign-in

The Subscriptions banner listed every failed health check, so usage limits,
exhausted quotas, and temporary provider failures buried the accounts that
actually needed a sign-in. It now lists an account only when its latest check
says it must be signed in again (`needs_reconnect`), and the daily health email
follows the same rule. Google
subscriptions are checked by asking Cloud Code about the account instead of
sending a completion, which answered "Requested entity was not found" for
healthy accounts. Health checks run once a day plus once after boot instead
of hourly, and the account action reads "Sign in again" and explains that the
account stays in place.
