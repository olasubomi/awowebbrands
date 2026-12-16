# SWS-38 · Recurring events and Google Calendar in Preview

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
