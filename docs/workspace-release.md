# Workspace production rollout

This guide supersedes Preview-only restrictions in the initial feature notes. Use the same tested revision for Preview and production. Keep their environment settings, databases, mail and OAuth credentials separate.

## Access and data

- SWS_PUBLIC_ACCOUNTS_ENABLED=true with staff support enables public OTP sign-in and the profile APIs on Preview or production. A public account has no team, organizer, scheduling or inquiry management privileges. Existing staff and invitation records take precedence over public registration, including for suspended or expired users.
- Production writes to sws_profiles_prod using the verified user ID as the unique key. Preview stays on sws_profiles_preview. Professional profile patches update individual fields. The existing trainingInterest preference is preserved. See public-account-preview.md for field limits and HTTP responses. No backfill or copying between databases is required.
- Production keeps the sws_auth_prod_ prefix, sws_staff_prod and existing inquiry, event and response records. The recurrence store adds sws_community_prod_series with a through index, an event seriesId/startsAt index and a partial unique Google calendarId/eventId index. Check for duplicate linked events before deployment.
- GET, POST and DELETE /api/workspace/availability are available to signed-in accounts when Google is enabled. Personal OAuth uses the same environment callback and a separate busy: connection. Google must allow calendar.freebusy. Only the owner can read their primary calendar's next 14 days of busy intervals.

## Calendar

SWS_GOOGLE_SHARED_SYNC_ENABLED=true enables production reviews and demand-driven checks against SWS_GOOGLE_DISPLAY_IDS in order. Preview uses SWS_GOOGLE_CALENDAR_IDS. See recurring-events.md for the API and five-minute check interval. An administrator must successfully refresh the calendar once in each environment. Only confirmed explicitly public meetings organized by the first source qualify for automatic publication. Default-visibility series require an audience decision. Do not assume a Preview approval applies to production.

Selecting a review source never changes the production export destination. Imported meetings must be edited in Google. Explicit exports from SWS use the original linked calendar and mark restricted audiences private. Calendar owners with elevated Google access can still see details. Private test copies remain exclusive to Preview.

## Verification and rollback

Check public event JSON, ICS, login, redirects and anonymous denials. Verify Google consent and personal busy times with a signed-in test account. Restore the prior production deployment if sign-in, authorization or data isolation fails. Preserve collections and indexes on rollback. To disable only new registrations and profile endpoints or shared sync, disable the relevant flag and redeploy. Review any already published listings separately.
