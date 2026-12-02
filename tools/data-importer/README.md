# Hackathon data importer

`import_hackathons.py` imports hackathon listings from the Brabble API into the
configured HackHub MongoDB database. The importer is an operator-run
supplement to the API's scheduled catalogue scrapers; it is not the
recommendation engine.

## Setup and run

Provide `BRABBLE_API_KEY` and `MONGODB_URI` in `tools/data-importer/.env`.
`MONGODB_DATABASE` is optional; when omitted, the URI's database is used, with
`HackHub` as the fallback. For compatibility, the script also checks the
legacy `data_importer/.env` path.

Install the Python dependencies used by the script (`requests`, `pymongo`, and
`python-dotenv`) in the active Python environment, then run from the
repository root:

```sh
python tools/data-importer/import_hackathons.py
```

Keep the environment file private and never commit API keys or database
credentials.

## Data mapping and validation

The importer normalizes source records into the `Hackathons` collection,
including `skills`, `domain`, `mode` (`ONLINE`, `OFFLINE`, or `HYBRID`),
deadline/event dates, prize, organizer, source, tags, and source URL. Skills
and domains are catalogue attributes; user recommendation preferences are
stored separately on the `User` model.

Records with validation issues are written to `IngestionQuarantine`; valid
records are upserted by source and external ID. The importer does not mark
catalogue entries inactive merely because they are absent from a response.
Confirm that the provider response is a complete snapshot before scheduling
this job.

See the repository [README](../../README.md), [API specification](../../docs/API_SPEC.md),
and [architecture overview](../../docs/ARCHITECTURE.md) for the application
setup, endpoint contract and data flow.
