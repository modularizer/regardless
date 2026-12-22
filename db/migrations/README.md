# Database setup

The read-only weather explorer needs no database. For the optional private archive,
follow [local archive setup](../../docs/LOCAL_ARCHIVE.md). Apply
[`0001_initial.sql`](0001_initial.sql) once to a **new, empty, dedicated
PostgreSQL database**:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f db/migrations/0001_initial.sql
```

This creates the full initial schema, including the event store, weather and
imagery archives, personal records, connected-agent settings, and notification
tables. It does not start jobs, download data, or enable providers.

The former numbered setup files are consolidated into this baseline. Their
history remains in Git. The baseline is **not an upgrade** and must not be
reapplied to a database initialized by the former chain. Back up any such
database and preserve it rather than dropping or reinitializing it.

`npm run setup` can apply this baseline on the first run if
`ENABLE_LOCAL_ARCHIVE=1` and `DATABASE_URL` point to a dedicated database.
Later runs validate the baseline marker and skip it. Setup refuses an
unrecognized non-empty database and never drops tables.


Existing hosted installs apply the additive range, daily index, structured archive,
and [surf samples](0005_surf_samples.sql) upgrades at initialization. These
upgrades preserve existing rows and do not retroactively populate Surf history.

The [homepage snapshot upgrade](0006_home_weather_snapshots.sql) adds a
disposable, indexed PostgreSQL read model for the main forecast, recent
forecast revisions, recent days, and context. It stores only the validated
place/source-specific weather results, not profiles. Snapshot refresh is
asynchronous and does not change the canonical provider archive. The static
browser build still uses IndexedDB.
