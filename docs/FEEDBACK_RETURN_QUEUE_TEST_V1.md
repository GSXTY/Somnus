# Test-only return-to-queue and read-only source edit history

Existing handling POST gains action return_to_queue with nonblank reason and
expected_version/expected_source_hash/operation_id. Explicit can_return_to_queue
is true only for active assigned owner/admin and nonterminal current records.
One transaction changes status=new and all assignee fields=null, clears obsolete
current status_reason, and appends one actual actor/time/reason/diff audit. Existing
source text, results, old progress and outcomes remain preserved in audit/current
result fields; no fabricated follow-up or history reset. Same operation replays the
receipt; source/version conflicts do not partially clear assignment.

Manual history adds action source_edit from actual preexisting non-workflow
feedback_detail_events rows with real old/new source fields. Its id is str(original
row id), globally unique in the same event table; version/source_hash/operation_id
are null because that old audit did not record them. No values are reconstructed
from today's source. These records are never progress, mutable, retractable or
receipts. Current raw permissions gate old source detail values. Without raw access
only redacted changed-field markers and real actor id/time remain. Account display
names resolved now are explicitly actor_name_basis=current_account, not a forged
historical snapshot; missing accounts use unknown basis.

changes is {field:{from,to}} (structured_json becomes structured object). Strings
longer than2000 characters are explicit excerpts with changes_truncated=true and
change_lengths; original immutable audit remains complete. This keeps the existing
bounded history response/pagination contract. No overview private source exposure.

All changes are isolated TEST source only. No schema migration, worker change,
production write, existing R9 artifact modification, or server deployment.
