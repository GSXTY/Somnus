# Manual workflow v1 (R5)

Manual feedback remains authoritative in feedback_issues (schema 8). Existing status,
assignee, priority, resolution, reason, dates, old events and immutable legacy source
are preserved. App pipeline and its handling database are never used.

All additions use workflow_version=1. Native prefix remains /api/assistant/team-feedback;
gateway prefix /api/feedback. Route suffixes:
- GET issues/{id}/handling
- POST issues/{id}/handling
- GET issues/{id}/handling/events?offset=0&limit=20
- GET issues/{id}/handling/operations/{operation_id}

GET handling returns {workflow_version:1,handling_supported:true,current_actor,
source:{source_hash},handling}. Existing issue DTO also adds handling and source_hash.
handling matches App handling DTO (five statuses, assignee, priority, permissions,
allowed_statuses, first_followed_at,last_followup_at,last_followup_preview,
resolution,closed_reason,source_updated). version is existing issue.version, initially
at least 1. Existing current state is NEVER reset. recorded means an actual new
workflow event exists, not that legacy state is unknown. legacy_provenance is kept
separately by existing legacy_source. Old status_reason/resolution remain visible.

POST body exactly App contract: action,expected_version,expected_source_hash,
operation_id plus action fields. action claim is atomic self-assign/start; assign
is admin-only; follow_up requires note; update accepts status/priority/note/reason/
resolution/closed_reason; reopen requires reason. New resolve requires resolution;
new defer/close/reopen/return-to-new requires reason. Terminal items require explicit
reopen. closed_reason enum duplicate/not_an_issue/cannot_reproduce/other. Server
calculates meaningful; assign/priority never raise coverage. Member handles only
self-assigned items; author editing source remains separate from processing rights.
Local test source may verify/assign only current identity, never fabricate a roster.

source_hash is SHA256 of canonical current raw/structured description/title/summary,
not creation payload_hash. expected_version and source_hash both checked for fresh
operations. Actor-scoped operation_id exact replay returns original receipt and
current handling even after later edits; different body with same id =>409.
Receipt {operation_id,event_id,applied_version}; response includes duplicate.

New audit namespace new_json.manual_workflow_v1 is written in existing
feedback_detail_events, in the SAME IMMEDIATE transaction as current fields.
No schema version/table changes. Only namespace-recognized events count as new
workflow. Original history rows remain unchanged. Events include operation_id,
action, actor snapshot, source_hash, old/new status, note/reason/resolution/
closed_reason, changes, meaningful, created_at. GET operations is caller-only.

Overview adds handling (same counts/ratios/status_distribution/backlog shape
as App). Ratios 0..1|null with numerator/denominator; closed never resolved.
followed coverage explicitly means recorded since workflow upgrade, excludes
unverifiable legacy handling; coverage_basis='workflow_v1_events_only'.
Manual filters add handling_status (five states or open), followed yes/no,
assignee_id me/unassigned/actual id, backlog older7/older30. All SQL counts/list
use the same cohort; no client-page filtering.

Old status/manage/bulk processing paths must reject with workflow_upgrade_required
when they would change protected processing fields, so old clients cannot bypass
required reasons/ownership/audit. Original text/edit, archive, attachments and
legacy read-only history remain available. Source edits cannot change resolution/
notes as a backdoor; processing notes/results use explicit workflow actions.
Existing creation/import status is preserved as recorded source history, not newly
invented follow-up events.


Implementation limits: note/resolution <=2000 Unicode codepoints; reason<=1000.
POST UTF8 JSON cap32KiB; history limit<=10 with96KiB UTF8 dynamic item budget.
Clients advance history offset by actual items.length. Text is not truncated.
All event/receipt IDs are strings. Events optionally expose legacy_baseline with
old status/resolution/status_reason/resolved_at/closed_at/notes; it is explicitly
legacy evidence, not an invented timed human workflow action.
The full old/new overview shares one SQLite read snapshot using a ContextVar
scoped to the current call and store, not a mutable store-wide connection cache.
Deployment compatibility_check(cls) is pure/no database; server installation
adds the helper and precise import/router hooks, never replaces installed modules.
