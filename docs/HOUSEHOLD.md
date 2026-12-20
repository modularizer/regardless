# Household profiles

Complete [the initial database setup](LOCAL_ARCHIVE.md) and restart the private Regardless instance. Existing personal data stays on the primary profile and is not copied or reassigned. Open the profile button in the header to name the primary profile, add a person, or switch profiles. Each tab keeps its own selection and new tabs remember the most recent choice. A switch reloads the current page; finish or save any open draft first.

Wardrobes and their private photos, personal weather/outfit logs, custom measurements, trail reports and their photos, aurora sightings, custom reports, and check-ins are separate under each person. Shared sources, sensors, official forecasts, and collected provider records remain household-wide. Appearance defaults are per person in each browser. These profiles organize one trusted household: they are not separate logins or access controls against another person who can already use the local account. Keep the instance private.

## Log two outfits with one sentence

From the primary profile, say or type: **“I wore a fleece and my wife wore a rain shell.”** Set the household person’s relationship to Wife first, or say their profile name. The relationship is to the primary profile; on other profiles, use people's names. The local interpreter prepares a separate named review card for each person. Check the cards and choose **Save both outfits**. The entries commit together or neither does. A time or location applies to this shared outing; past observations still require a time. Ambiguous names and relationships are not silently assigned.

When pairing an agent from Ask, the session uses the active profile. For a remote MCP connection, provide that session’s board ID and agent key in the headers in addition to the configured gateway token. Unpaired admin-agent requests use the primary profile, never the most recently selected browser profile. The check-in wake worker processes due work for all registered profiles and stores receipts with the person who owns the check-in.
