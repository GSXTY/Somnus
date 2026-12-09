# Feedback lifecycle v1 (R9)

Additive lifecycle_version=1 on responses/handling; wire schema/workflow1 preserved.
No raw-source/AI writes, no schema migration, old records/events never fabricated.
Same gateway Accounts is team boundary. HTTP startup installs overlay through R6
known direct hooks. Source sync/classification worker never mutates human workflow.

Existing handling POST paths and CAS expected_version+expected_source_hash+
operation_id/receipts remain. Resolve uses action:update,status:resolved,resolution
(nonblank, manual<=2000/App<=4000), only current assignee or admin, and assignee
must exist. permissions.can_resolve explicitly reflects this. Unassigned items must
be assigned first. Old direct_status=resolved without result is rejected409 with
resolution_required (or assignee_required/forbidden), never silently accepted.
Old resolved records with empty results remain unchanged and visible.

edit_result {resolution} requires resolved current state and owner/admin;
permissions.can_edit_resolution. It changes result only, preserving resolved_at.
An immutable audit records actual actor/time/old/new result. Detail handling adds
result_updated_at/result_updated_by only from real edit_result/resolve audit.

follow_up {note} in detail requires owner/admin (can_add_progress). Original
follow_up events are editable/retractable only by their original actor or admin.
correct_progress {target_event_id,note}; retract_progress {target_event_id,reason?}.
Target is exact existing progress event id in same issue/source, never another
source's event or an audit correction. Both use normal subject CAS/hash/opid.
Corrections/retractions append audit; original row/note remains immutable.
Events expose is_progress,can_edit,can_retract,edited,retracted,target_event_id,
edited_at/retracted_at,editor/retractor. Effective note is corrected text; withdrawn
note is empty. Original text remains immutable in DB audit; authorized detail history exposes original_note and changes for audit, never overview preview.
No fake actor/time for legacy rows. can_edit/retract false for other actors.

General direct status/assign remains active team permission. Transition to deferred/
closed requires nonblank reason; leaving resolved/closed requires reopen reason.
can_reopen owner/admin only. update/reopen existing strict actions stay valid;
closed_reason optional for direct close (empty unknown, never fabricated enum).

Projection replays progress mutations, excludes withdrawn progress from effective
meaningful coverage and last preview, preserving other real handling events and
current state. Edits do not replace created_at/resolved_at. Current+audit+derived
App handling preview/first_followed values update atomically; manual uses equivalent
same-snapshot SQL/event projection. Old direct clients can continue allowed direct
nonterminal operations, but cannot bypass new resolve/reason requirements.

Missing/blank required result or reason returns409; malformed value types return400. Raw originals and all previous handling events remain immutable. New direct state changes stay nonmeaningful; existing explicit strict handling semantics are preserved.
