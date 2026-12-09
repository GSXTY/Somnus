> 历史 R6 合同：终态说明与结果规则已被 FEEDBACK_LIFECYCLE_V1.md 取代；当前服务器以显式 lifecycle_version 能力和生命周期合同为准。

# Direct list workflow v1 (R6)

Wire schema_version=1/workflow_version=1 remain compatible. New explicit
`direct_workflow_version=1` appears on response and handling. The same gateway
Accounts instance is the team boundary (no independent team_id currently exists).
Only its currently authenticated active member/admin may operate. Manual raw text
editing stays author/admin only; direct permissions never grant raw edit access.

Existing handling POST paths accept two new actions, no old-action fallback:
- direct_status: status (one of all five states), optional note
- direct_assign: assignee_id (active real account id or null), optional note
Common expected_version,expected_source_hash,operation_id remain required.
No claim prerequisite, implicit assignment or fabricated resolution/reason.
All five states can transition directly; terminal timestamps reflect actual status
change time, prior outcomes remain in immutable audit. New resolution/reason may
be empty. No new tables/schema versions or pipeline eight module edits.

handling.permissions.can_direct_status/can_direct_assign are explicit booleans;
handling.allowed_direct_statuses contains all five states when allowed.
Server fields and UI both require the explicit new version. Old servers remain
readable but direct controls disabled. Roster uses existing authenticated assignees
route, minimal id/username/display_name/active; no inactive target assignments.
Source App.userid is never a Somnus account. Local legacy manual data remains
local, and requires current server-authenticated roster for assignment; if unavailable
only assignment is disabled, status is independent. Session/origin changes invalidate
roster results, permissions, drafts and pending operations.

Direct status/assignment audit is nonmeaningful for communication-followup coverage,
even when an optional note is provided. It is evidence only of the exact human
state/assignment operation, not a fabricated customer conversation. Existing strict
follow_up actions remain explicit separately. Counts use current state; closed never
counts resolved. Existing historical first_followed_at is preserved.

CAS conflicts 409, source changes 409; actor-scoped exact operation replay returns
original receipt/current state, no duplicate event; mismatched body 409. Every audit
stores actual actor/id/display snapshot, time, old/new fields, actual optional note.
