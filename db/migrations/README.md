# Database setup

The read-only weather explorer needs no database. For the optional private archive,
follow [local archive setup](../../docs/LOCAL_ARCHIVE.md). Apply
[`0001_initial.sql`](0001_initial.sql) once to a **new, empty, dedicated
PostgreSQL database**:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f db/migrations/0001_initial.sql
```

This creates the full schema, including the event store, weather and
imagery archives, personal records, connected-agent settings, and notification
tables. It does not start jobs, download data, or enable providers.

The migration is **not an upgrade** and must not be reapplied to an initialized
database. Back up an existing database and preserve it rather than dropping or
reinitializing it.

`npm run setup` applies this schema on the first run if
`ENABLE_LOCAL_ARCHIVE=1` and `DATABASE_URL` point to a dedicated database.
Later runs validate the baseline marker and skip it. Setup refuses an
unrecognized non-empty database and never drops tables.
