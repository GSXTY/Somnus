# Linux gateway deployment source

This directory contains reviewed deployment **source**, not a server installation or user data. The application code remains in `data_gateway/`, `agent_core/` and `server/`. No private `.env`, certificate key, account database, feedback database, documents or build archive belongs here.

## Current complete payload

From the repository root:

```sh
python -B deploy/gateway-linux/prepare.py --output /absolute/external/fresh-gateway-build
```

Omit `--output` to use `storage_paths.artifact_path('gateway-linux', 'current')`. Output must be a new directory outside the source tree. The ZIP is a closed source inventory with per-file SHA256 and Python 3.10 syntax checks. It includes accounts, SQL/dashboard, manual feedback schema 8 and private image validation, feedback AI, weekly AI, the independent App pipeline and human-workflow overlays, and the SQL proposal cache module. Optional DeepAnalysis and desktop services are excluded. `requirements-linux.txt` includes Pillow for the current image validation code.

This command does **not** connect to a database, call AI, install packages, modify a service or deploy to a server. Extract only into a separate review directory. Install its pinned requirements in an isolated Python environment and run `app/smoke_check.py` from that directory with the application on `PYTHONPATH`; the smoke uses synthetic credentials, prohibits database connections and checks the real authentication middleware. It does not prove production readiness.

The payload includes all App pipeline modules for import completeness; it does not enable the pipeline, install a worker/timer, migrate feedback data or configure AI. Those require a separately reviewed service configuration and upgrade plan.

A current full payload is not an automatic in-place upgrade. An administrator must review the existing account/feedback schemas, service user, private environment, TLS trust, enabled features and backups before selecting an upgrade procedure. Never extract over `/opt/somnus-gateway/app` or replace private configuration blindly. See [DATA_GATEWAY.md](../../docs/DATA_GATEWAY.md).

## Feature deltas and historical upgrade contracts

- `feedback-ai-v1/prepare.py` and `weekly-ai-v1/prepare.py` produce narrow deltas for the compatible **already installed** gateway described in their quickstarts. Their payload names, checksums and installer contracts are unchanged; output now uses a fresh external directory through `--output` or `storage_paths`. These are not full gateway installers.
- `templates/`, `feedback/`, `feedback-v2/`, `feedback-v3/`, `database-v1/`, and `dashboard-v1/` retain the deployment and rollback contracts used by existing installations. Their historical `prepare.py` entry points fail closed: copying today's source into an old schema/version ZIP would silently produce an incomplete, incorrectly labelled upgrade. Rebuild an old release from its corresponding Git revision and compare its original artifact hash; do not regenerate or overwrite an old release name from current main.
- Existing server databases, immutable historical reports and installed archives are not changed by this repository cleanup. Historical scripts remain available for review, not as a recommended sequential installation guide.

The template bootstrap is deliberately fail-closed: business endpoints remain disabled until explicitly configured. Account SQL roles, table allowlists and dashboard access must be deliberately enabled; AI remains off without private server configuration. TLS verification must remain on. The `repair-localhost-tls.sh` repair requires an explicit server IP and only applies to its exact documented old configuration.

The current source payload includes the bounded 7/14/30-day dashboard aggregation and its operations projection. Building this archive does not upgrade any running gateway or change database contents. Older servers may return an explicit unsupported-range error until separately upgraded.
