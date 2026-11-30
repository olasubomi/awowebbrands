# SWS-14: Public account preview

Enable `SWS_PUBLIC_ACCOUNTS_ENABLED=true` only for this test branch's Vercel Preview, alongside existing admin and staff settings. Set `SWS_AUTH_ORIGIN` to that branch's canonical HTTPS URL and verify the database, auth secret, and mail sender are configured for Preview. Use a separate Preview database for the test. The flag has no effect in production.

At /login, verify a new email with the six-digit code. It opens the shared workspace with no staff, scheduling, or community grant. At /workspace/profile, set Software Training interest and sign out. Sign back in and verify the preference persisted. A second account must start unchecked. The preference is stored by verified account ID in the Preview profile collection; it is not consent to email.

Also exercise an existing staff invitation and a suspended account. Approved staff retain their existing scopes; a public session issued before an invitation must not pick up that invitation's permissions. Sign-in return paths are limited to known workspace pages, and only profile/workspace for public accounts. Turn the flag off to close public enrollment and public workspace access without deleting preferences.
