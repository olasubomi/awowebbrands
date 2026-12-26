# Organizer calendar display

The monthly calendar includes both sources by default for connected organizers. The first source is SWS Community Events and the second is SWS Team Meetings. Preview uses SWS_GOOGLE_CALENDAR_IDS. Production uses SWS_GOOGLE_DISPLAY_IDS, an ordered comma-separated list of approved secondary calendar IDs used only for reading. The Google account must have access to each source.

The existing organizer status endpoint returns displaySources. GET /api/workspace/google-calendar/agenda accepts an optional zero-based source index. Omission preserves the original destination. No user-supplied calendar ID is accepted. Private, confidential and Preview test entries are excluded. This does not grant public access or change the connected write destination. No schema migration is needed.

The two source checkboxes filter the month independently. Display choices are stored per account in this browser. Filters never change event permissions, source selection for imports or the underlying meetings.

Preview also filters published SWS events by audience. Personal busy times use the existing 14-day availability API. Optional holiday and birthday ICS files support all-day dates and simple yearly repeats. File data stays in memory in the tab and must be selected again after reloading.
