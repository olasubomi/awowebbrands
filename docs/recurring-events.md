# SWS-38 · Recurring events and Google Calendar in Preview

For production deployment, see [workspace-release.md](workspace-release.md). The original Preview instructions follow.

## Organizer workflow

Use **Workspace → Events → Create event**. The date and time inputs use the device clock. The selected event time zone determines subsequent wall times and the inclusive last date. Select daily, weekly or monthly, an interval from 1 to 12 and optional weekdays. Include the first date’s weekday. Leave the end date empty for an ongoing schedule.

Each occurrence has its own detail page, RSVP and attendance record. Edit one date to make an exception. From an upcoming regular occurrence, choose **All upcoming occurrences** to change the time on the same local day, title, description, duration or link. The audience and zone stay fixed. Individual edits survive general edits. Cancelling the series cancels all upcoming dates including exceptions. Completed meetings retain their history. To change the repeat pattern, cancel upcoming dates and create a new series.

Visitors can view published dates on `/events` without Google or an SWS account. Member and staff restrictions still apply. My Workspace uses the same dated records. Calendar downloads contain individual events with stable UIDs. The existing export limit is 100 events.

## Google Calendar

Only an active organizer or administrator with an existing connection can refresh the dedicated SWS calendar. Opening `/workspace/events` refreshes linked dates. **Refresh Google meetings** runs the same operation on demand. This is page-driven, with no background worker. The public calendar reads the last saved SWS data.

- If a linked Google meeting becomes recurring, future Google instances inherit the SWS audience. A match uses the saved calendar and event IDs. Matching by title could publish the wrong calendar, so titles alone never establish ownership.
- For an unlinked series, mark the intended meetings public on the designated Google calendar and select **Publish** in the organizer panel. Only explicitly public timed occurrences are eligible. Personal calendars, guest lists, descriptions and all-day Google events are excluded. The existing RSVP rules protect Meet links. Moving meetings retains their IDs when Google retains the instance identity. A complete refresh retracts missing, private or cancelled future dates.
- From the first date of a new, unmodified native series, choose **Publish series to Google** to create one repeating Google event. Do this before separately linking individual dates. Use **Sync** on a date for subsequent outbound changes. Individual date sync does not change Google's master rule. A series-wide SWS edit does not automatically push all future changes to Google. Google changes that regenerate instance identities or change the whole schedule may require organizer review.
- Unsynced SWS edits are flagged. A changed Google ETag blocks stale overwrites. Review both calendars before resolving conflicts. Published data remains available after disconnect until changed in SWS. A disconnected calendar cannot supply privacy updates.
- The new Preview database is isolated. No production Google credentials, live meetings or historical attendance are copied.

## API and persistence

Existing event authorization, version checks and same-origin JSON requirements apply.

- `POST /api/workspace/events` accepts an optional `recurrence` object, for example `{"frequency":"weekly","interval":2,"weekdays":[1,3],"until":"2030-04-01"}`. Weekdays run Sunday 0 through Saturday 6. Monthly rules skip missing dates. A nonexistent spring-forward time is skipped. The earlier offset wins at an overlap. Duration is elapsed time.
- `PATCH /api/workspace/events/:id` accepts `scope` of `one` (default) or `series` with the usual version and complete event fields.
- `POST /api/workspace/google-calendar/events/:id` accepts optional `series: true` with version and withMeet. The initial Google RRULE uses an inclusive UTC cutoff and a deterministic provider ID. Later occurrence updates use the provider instance ID and If-Match.
- `POST /api/workspace/google-calendar/refresh` with `{}` refreshes linked events and returns candidates, changed count, conflicts and refreshedAt. Submit `{"publish":"<candidate ID>"}` to publish a selected public series. Pagination must finish within ten pages of 500 before any changes are applied.
- The additive `sws_community_preview_series` collection stores a UUID, template, actor, through and closed, indexed by through. Transactions require a replica set. Creation materializes 180 days from the first date. Event reads extend due series in batches of 20 when less than 173 days remain. Google refresh covers the next 180 days. Later dates may be outside the current window.
- Events add optional seriesId, recurrence, exception, googleHidden and Google metadata (masterId, nativeMaster, external, etag). Partial indexes cover seriesId with startsAt and unique Google calendarId with eventId. Existing one-off records require no backfill. Responses remain keyed by event and account. No new staff grants or OAuth scopes.
- To roll back, disable community access before reverting and keep the collections. Older builds do not understand googleHidden. Review withdrawn rows before enabling old readers. Rolling back SWS cannot undo changes made in Google.

## Verification

Run `npm test` with a disposable replica set in `SWS_TEST_MONGODB_URI`. With Playwright and Chromium available, run `node --test tests/events-browser.js tests/profile-browser.js`. Google API tests use fixtures. For a live check use a separate Preview organizer and calendar, publish a short series, move and cancel separate dates, refresh twice and check the public calendar, protected links, and per-date RSVPs.

## Shared business calendar in Preview

These Preview safeguards supersede the outbound sync workflow above. Open **Workspace → Events → Calendar settings**. The first ID in the Preview-only comma-separated `SWS_GOOGLE_CALENDAR_IDS` allowlist is the shared business calendar. The second and third are previous and legacy Preview calendars. Select an approved source to compare calendars. Selection is per organizer and Google verifies access. Changing source preserves previously imported dates. It does not move Google events or change production. Refresh the original source to reconcile its changes.

The organizer status API shows the environment, connected email, available IDs, effective ID, name and last successful refresh. The existing calendar POST accepts an approved calendarId. The Preview connection stores selectedCalendar and calendarInfo separately from its original calendarId. No production database access or credential copying is required. Existing Google consent is unchanged. Google may deny access if another OAuth application created a calendar.

On allowlisted Preview calendars the organizer overlay includes default and public events. Timed default series (including omitted Google visibility) require explicit approval. The refresh API returns defaultVisibility on those candidates. Submit publish with the series ID and defaultCalendar with the selected calendar ID to include default dates. Each imported occurrence stores googleCalendar.defaultApproved to carry approval across refreshes for that owner, calendar and series. Missing approval hides default dates. Private and confidential dates are always excluded. No migration is needed. A Preview publication writes only to the Preview database. Calendar settings and the Google overlay are organizer-only.

Preview refuses all Google event edits, cancellations, Meet creation and real meeting exports. Create a meeting with the **Private test** audience to test with Preview organizers. Its creator can explicitly send one date as a private, transparent Google copy with no guests, description, conference or reminders. Later edits remain local. Remove the copy in Google when finished. Calendar administrators can still see private events. Test records cannot be converted to public events, do not appear in the public calendar or ICS and are excluded from incoming sync.

### Organizer calendar review

Selecting a source saves it immediately via the existing calendar endpoint, then calls the refresh endpoint. Selection never approves a series. Refresh returns candidates and published arrays with a title, count of upcoming dates and next start (ISO timestamp) per series. Candidates retain the Google series ID and approval requirements. The displayed total combines upcoming eligible dates waiting for approval with public scheduled recurring dates on this source. It excludes private dates, hidden dates, cancellations, single meetings and unresolved dates that are neither public nor eligible for approval. The changed field remains a write count. An unchanged refresh can still show published dates. These summaries are computed during refresh and require no schema migration.

### Personal availability and developer access

Preview allows an authenticated account to POST an empty JSON object to /api/workspace/availability for a separate Google calendar.freebusy connection. The existing callback uses a single-use, session-bound busy state. Personal credentials use the encrypted Google connection collection under a separate busy: account key. DELETE clears this connection independently. GET reads the primary calendar for the next 14 days and returns connected, email, timeMin, timeMax and busy intervals (start and end). Disconnected accounts get connected false. Busy intervals are not persisted. Provider errors must not be interpreted as availability. Google OAuth consent must permit calendar.freebusy.

My Workspace shows the owner's intervals and flags conflicts on upcoming cards. Poll participants can check for conflicts before voting. Only unanswered conflicting slots are preselected No. No vote is submitted automatically. Other participants do not get access to a user's Google times or titles.

Event visibility accepts developers for developers and administrators. Creating events still requires organizer access. The Google refresh approval body accepts optional visibility for a new series. Subsequent dates retain the linked SWS audience. Published summaries now include visibility for authorized audiences. No data migration is required. Google Calendar ACLs and invitations are independent of website visibility. Shared calendar organizers with direct Google access can still see the source meetings. Use a restricted Google calendar for sensitive information.

### Automatic shared calendar checks in Preview

After the first successful administrator refresh in Workspace Events, calendar list requests and the public ICS export check both configured sources when five minutes have elapsed. Open event lists also reload at five-minute intervals while visible and idle. This is demand-driven. There is no always-on worker. No additional Google scope, write or production job is required. Manual refresh reviews the selected source immediately.

The existing Preview Google connections collection holds a single schedule record keyed by `sws:calendar-refresh`. It stores the admin account ID, email, Google subject, next check time, last check time and failed source IDs. Credentials stay in the original encrypted connection. A database lease serializes automatic checks. Each run checks current admin permissions and the connected subject. A disconnected or ineligible owner cannot run checks. Another admin can bind on refresh if the previous connection is no longer eligible. Provider failures leave the last saved events in place for that source.

New timed, confirmed Google events, including individual dates, qualify for automatic public listing only when the first configured business calendar is their organizer and Google explicitly marks them public. SWS exports and private tests are excluded from automatic publication. The Google response field mask now includes organizer email. Existing restricted series retain their SWS audience. New default-visibility series and series on the previous calendar still need an initial audience selection. Switching the review source does not move Google events. No public API accepts an owner ID or calendar ID to trigger a targeted automatic check.
