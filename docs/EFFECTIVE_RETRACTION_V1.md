# Narrow effective-record retraction v1 (TEST)

Existing handling POST: action retract_effective, exact target_event_id, nonblank
reason plus expected_version/expected_source_hash/operation_id. Explicit feature
version effective_retraction_version=1 on handling/response/events. Old services
without capability never show this control.

Only originally meaningful claim/start records with empty note/reason/resolution
are eligible. Only their original active actor/admin may revoke their effective
count, and only when current state is new and assignee=null. Otherwise explicit
blocked_reason says return_queue_first/terminal_record/not_author/unsupported_event.
Never implicitly change status, owner, results or original audit. Progress uses its
existing retract_progress control; results use editing/reopening, not this action.

A new immutable retract_effective audit stores actual actor/time/reason/exact target.
Original DB meaningful remains true. Read projection original_meaningful retains
this fact; effective meaningful/counts_as_followup becomes false, with
 effective_retracted/effective_retracted_at/effective_retractor metadata. Exact-op
replay returns same receipt/current state; repeated fresh revoke rejects409.
Wrong/source-edit/correction/deletion/result/cross-record targets are refused.

App current summary and manual same-snapshot projection exclude only that target;
other valid events remain. First/last preview, coverage, filters and day trend all
use the same exclusion. Deleted guards forbid this mutation. No original content,
images, provider configuration, worker unit, schema or real user data is modified.

Pure active_effective_retraction_count(db,kind='app'|'manual') checks the respective
human-workflow DB, performs no write, and rejects unknown ledger version/target
shape. Any positive count conservatively blocks downgrade to an implementation
that would re-count old revoked activity; never clear audits or restore old DB data.
