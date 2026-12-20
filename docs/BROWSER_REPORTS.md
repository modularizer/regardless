# Reports and check-ins in the browser build

- In Ask, “show my custom reports” opens the current profile’s saved reports. **Open report template** accepts a local JSON form (not HTML or executable code). The existing answer wizard previews the form and asks for explicit confirmation before saving. Templates passed by trusted agents can be opened as files, but the browser does not host an externally reachable agent board.
- “Remind me to check the snow tomorrow at 8 AM” opens the normal check-in draft. “Show my check-ins” shows upcoming and due records from this device. Mark a check-in done to advance a repeat. Daily and weekly repeats use the same time zone and daylight-saving rules as the hosted build.
- This is a saved browser check-in list, not a background alarm. Closing or suspending the tab can prevent browser code from running. This mode does not send notifications or promise wakeups.
- Reports and check-ins live in IndexedDB and are isolated by household profile. You can optionally transfer them with the explicitly paired private sync token, in either direction or both. A report already saved under the same ID is immutable; conflicting copies are reported, not overwritten. A transferred check-in can advance in time or be marked done, but older copies cannot undo progress or restore finished check-ins. Independently diverging check-ins remain unchanged and are counted as conflicts. There are no propagated deletions. Clearing site data removes the device copy.

Minimal report template:

```json
{"title":"Trail conditions","fields":[{"id":"surface","label":"What was the surface like?","kind":"choice","options":["Dry","Wet","Snowy"],"required":true}]}
```
