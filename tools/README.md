# Project tools

| Directory | Purpose |
|---|---|
| [data-importer](data-importer/README.md) | Operator-run catalogue import. It maps hackathon skills, domains, and mode used by recommendation ranking. |
| [loadtest](loadtest/README.md) | k6 browsing, search, and login scenarios; current scenarios do not measure recommendations. |
| `monitoring/` | Prometheus/Grafana monitoring assets; see [monitoring documentation](../docs/monitoring.md). |

The importer and API scrapers feed catalogue records to the active API. The
recommendation service runs inside the API and uses user profile skills and
preferences; sponsored results additionally require explicit consent.
