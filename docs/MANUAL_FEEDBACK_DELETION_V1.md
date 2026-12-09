# Manual feedback soft deletion v1 (isolated test)

Manual deletion is independent of business status, withdrawn and archived.
No schema migration: append-only feedback_detail_events.manual_deletion_v1 ledger.
App/mobile_app is not eligible. Original content, images, results, progress, owner,
status and all prior history remain intact.

Existing /issues/{id}/handling POST actions soft_delete and restore_feedback:
required expected_version,expected_source_hash,operation_id; optional reason<=1000.
Active submitter/admin deletes; only current active admin restores. Same-op exact
replay returns original receipt and CURRENT record state. Reuse with changed body
or stale source/version rejects409; a fresh redundant request returns already_deleted
or not_deleted409. Current permissions are checked again before receipt replay.

GETissue outer+nested Issue and processing receipts expose deletion_version1,
deleted,deleted_at,deleted_by,can_delete,can_restore. Overview/list expose
 deletion_supported/deletion_version1/can_view_deleted(admin). Missing capability
never enables controls. Deleted default lists/overview/backlog/export/current report
projections exclude the record; view=deleted is explicit admin/manual-only recycling
view and retains archived/withdrawn combinations. Restore restores prior visibility
according to original independent flags. Stored weekly report JSON is never rewritten.

All active manual writes, including legacy status/manage/withdraw, source edits,
progress corrections and image uploads, are guarded by current deletion state under
same database transaction. Deleted detail/raw/image/timeline reads only author/admin.
Deleted history is read-only and immutable deletion/restore audits are nonmeaningful,
so they never inflate follow-up coverage. Existing operations receipts remain scoped.

Native source provenance is emitted only after actual transport success. Explicit
server mode uses the connected server and never falls back to local data. Legacy
mode remains separately labeled and preserves local originals; no automatic upload.
Normal startup mode is server. No production deployment or real-data write performed.

Pure active_deleted_count(db) plus validate_ledger(db) is shared for rollback guards.
Unknown ledger versions/types fail closed; active tombstones prevent rollback to
an older server that would otherwise display deleted records. Never clear ledger,
map deletion to withdrawn, or restore obsolete database snapshots as a rollback.
