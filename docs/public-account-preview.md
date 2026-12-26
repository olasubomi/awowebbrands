# SWS-14 / SWS-33 workspace Preview

For production deployment, see [workspace-release.md](workspace-release.md). The original Preview instructions follow.

Use the PR #21 branch Preview only. Configure the existing admin and staff settings, a separate Preview database, mail sender and auth secret. Set `SWS_AUTH_ORIGIN` to the canonical HTTPS branch origin and `SWS_PUBLIC_ACCOUNTS_ENABLED=true`. Public registration and the professional profile API require staff support and `VERCEL_ENV=preview`. Disable the flag to close public access without deleting records.

## Pages and access

- `/workspace` links to authorized tools and existing public services. When community events are enabled, public accounts read published events from `/api/community/events`. Members with workspace event access use `/api/workspace/events` and their own `/api/workspace/attendance`. The latter counts recorded attendance at completed, scheduled events. Missing sources and errors never generate activity values. There is no program enrollment, course progress or automatic booking in this change.
- `/workspace/profile` is the canonical profile. Verified email, relationship and roles come from the existing session and staff authorization flow. They are read-only. Edit one section in place. Cancel restores saved values without a request. Failed saves leave the draft editable.
- Link contextual edits to `#personal`, `#experience`, `#skills`, `#career` or `#availability` on My Profile. Keep future program-specific answers on enrollments. No preference is required for discovery.

## Owner API and storage (SWS-32)

`GET /api/workspace/professional-profile` returns the signed-in user's flat profile or `{}`. Same-origin JSON `PATCH` now accepts any nonempty subset including the previous full payload. It returns the normalized submitted fields. For example, `{"occupation":"Teacher","industry":"Education"}` leaves skills and all other omitted fields untouched. Unknown keys (including owner IDs and grants), wrong types and invalid values reject the entire patch with 400. Missing sessions return 401, denied access or wrong origin 403, oversized bodies 413 and storage failures 503.

| Section | Optional fields |
| --- | --- |
| Personal (new) | displayName, location, portfolio (HTTPS URL without credentials) |
| Experience | occupation, experience, education, industry |
| Technical skills | languages, skills (self-assessed text) |
| Career | targetRoles, seniority, jobSearchStatus, employmentTypes, workArrangement, locations, targetIndustries, targetCompanies, careerGoals |
| Availability (new) | timezone (runtime-supported time zone), availability, frequency, autoScheduling (boolean, off when absent) |

Strings are trimmed. Use an empty string to clear a field. Limits are 300 UTF-16 code units per string and 2,000 for careerGoals. The profile endpoint alone accepts up to 48 KiB. Scheduling consent is optional and confers no permissions.

The existing `sws_profiles_preview` collection has one document per verified Better Auth user ID (unique MongoDB `_id` index). The server takes this ID exclusively from the session. Atomic upserts set individual `professionalProfile.<field>` paths and `updatedAt` (BSON date). Concurrent writes to the same field are last-write-wins. No new collection, index, migration or backfill is required. Historical top-level `trainingInterest` and the legacy `/api/workspace/profile` GET/PATCH remain for compatibility pending retention review. Neither page calls that API. No marketing consent or staff grant is inferred.

Rollback by disabling the flag or restoring the previous Preview build. Leave stored data intact. Older whole-profile writers can replace new nested fields, so disable editing before rolling back.

## Verification

Run `npm test` (the database integration test requires a disposable `SWS_TEST_MONGODB_URI`). With Playwright and Chromium installed, run `node tests/profile-browser.js` for the mocked mobile UI regression. Set `CHROMIUM_PATH` for a system binary.

In Preview use approved test identities. Verify email-code login, edit and cancel each section, save and reload, sign out and back in, and compare a second account. Check the dashboard summary, existing invitation activation and suspended-session denial. Check that public accounts cannot open member-only events, polls, Jira or team management.
