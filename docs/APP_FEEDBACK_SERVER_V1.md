# Server App feedback pipeline v1

Scope starts at 2026-11-01 00:00:00 Asia/Shanghai, using source create_time, never update_time. Original fields and source revisions are retained; no source MySQL writes. This service uses a dedicated SQLite file, independent of legacy/manual feedback schema 8.

## Transport

Gateway prefix `/api/app-feedback/v1`; native prefix `/api/assistant/app-feedback/v1`. Native relay accepts only closed routes, uses the existing current account and verified TLS, and never enters local_feedback_test. GET has no job scheduling or model side effects. Active members/admins can read. Review/retry require administrator role. No client model key or local environment fallback.

GET `/overview`: schema_version=1, scope={from,timezone}, counts={total,ready,queued,processing,failed,needs_review,stale,missing_userid}, coverage={classified,total}, module_counts=[{module,count}], problem_type_counts=[{problem_type,count}], trend=[{date,count}], trend_bucket='day', service={sync,worker,ai}.

GET `/items`: offset (default0), limit (default50,max100), analysis_module, analysis_type, state, date_from/date_to, q (max64). Response={schema_version,scope,total,offset,limit,items}. Same filters apply to overview (pagination omitted). Each item={id,source_id,source:{userid,content_preview,create_time,update_time,attachment_count},analysis:{state,result_id,source_hash,title,summary,module,problem_type,generated_at,method,evidence,error_code,review_state,reviewed_at},review_version}. GET `/items/{id}` returns the item with `source.content` containing the original content. AI summary never replaces it.

GET `/items/{id}/raw`: {id,source_revision,raw:<complete original source fields>}. GET `/items/{id}/attachments`: {id,items:[{id,name,state,reason}]}. GET `/items/{id}/attachments/{attachment_id}` is reserved for a future resolver; this release always returns409 for existing references with awaiting_configuration. No guessed URL or claimed real image access. GET `/service-status` returns {sync,worker,ai}.

Service sync={state,last_attempt_at,last_success_at,error_code,backfill_pending}; worker={state,last_heartbeat_at,queue_depth,next_run_at,error_code}; ai={enabled,state,profile,error_code,next_retry_at}. Nonconfigured/not-run/offline states remain visible.

POST `/items/{id}/review`: administrator, optimistic expected_review_version, module/problem_type/title/summary. Human review is separate and takes precedence for its exact source hash. POST `/items/{id}/retry`: administrator, explicit acknowledgement, only failed/nonrunning jobs below durable attempt budget; ambiguous paid outcomes require explicit acknowledgement. Both are audited. Read-only UI may omit these actions.

## Classification

Modules: app/device/connectivity/data/other/unknown. Problem types: bug/usage/feature/other/unknown. `source=mobile_app` is separate. Aggregate `unclassified` bucket means no valid current result; failure never becomes 'other'. Each dimension sums to the same filtered total. Modules/types are orthogonal and versioned. Evidence must match exact source text offsets. Unsupported product identity remains unknown.

## Process and storage

`python -m data_gateway.app_feedback_pipeline --config <existing gateway.env> run-once` performs bounded synchronization then one bounded AI batch. A persistent systemd oneshot timer invokes it each minute, including after desktop shutdown; sync backfill resumes each minute and settled incremental sync runs every five minutes. No personal account token is used by this process. Existing DATA_AGENT_GATEWAY_FEEDBACK_AI_CONFIG/STATE are the only model configuration.

Environment: DATA_AGENT_GATEWAY_APP_FEEDBACK_PIPELINE_ENABLED=1, DATA_AGENT_GATEWAY_APP_FEEDBACK_PIPELINE_DB=/var/lib/somnus-gateway/app-feedback-pipeline.sqlite3. Existing ANALYTICS_DB_URL and read-only allowed table settings apply. Real image loading is explicitly deferred in this release. DATA_AGENT_GATEWAY_APP_FEEDBACK_IMAGE_ORIGIN is only a future reserved setting, not an implemented resolver; setting it does not enable downloads. Original references and counts remain visible.

Sources point at append-only original revisions. Queue uniqueness=(source id,source hash,taxonomy version,prompt version). Results are append-only and reference this exact revision. Reviews are separately versioned/audited. Page cursor advancement and ingestion commit together. SQLite IMMEDIATE transactions claim jobs and persist attempt state before provider access. An expired pre-call lease can requeue; an expired/ambiguous paid request becomes needs_review and is never silently repeated. Durable provider cooldown limits429/failed batches; a singleton worker lease prevents overlapping systemd/manual invocations. Source changes stale old results and enqueue a new bounded version. GET never enqueues anything.

## Deployment status

Source and synthetic tests are not evidence of a live server upgrade. Deployment must verify actual service/env/database ownership, snapshot existing SQLite files, install source atomically, validate nginx and the new timer, then run an explicit nonpaid check before the first bounded paid worker batch. Preserve all legacy/manual databases, attachments, accounts, certificates and private configuration. The current sandbox cannot SSH to the live gateway; the reviewed deployment package must be executed on the server by the owner.


Operational details: All generated_at/reviewed_at/last_*_at/next_retry_at/heartbeat values are integer Unix epoch seconds or null; original create_time/update_time remain original source strings. Coverage counts completed valid analysis (including a current human review), not independently verified correctness. All six counts.state values are mutually exclusive and sum to total; no job projects queued, empty/oversized text becomes a failed job without provider access. A valid model unknown remains unknown; missing valid analysis is unclassified. Current human review is effective ready and stops automatic work for that source hash, while original AI diagnostics remain stored. Review/retry must bind expected_source_hash as well as the optimistic version. Metadata-only source changes retain an immutable new raw revision but reuse a previous valid result for identical source text (method=reused, origin_result_id), with no model call; if no valid result exists the input attempt budget is carried forward. Evidence quote is verified as an exact substring and server computes Unicode offsets deterministically. Critical server paths (accounts, pipeline, AI config/state) must be absolute; relative paths are rejected explicitly. `status` is read-only and returns schema_version/scope/counts/coverage/service with no source text or identifiers. `check` is read-only, checks installed managed-provider compatibility, and makes no model request. Screenshots remain awaiting_configuration by the owner's explicit decision; no picture content is sent to AI.

Provider401/403 is a durable configuration halt, not a periodic paid retry: pending jobs pause until the server active profile id/endpoint/model/credential changes. Only a private digest is retained in the pipeline database; it is excluded from API status, logs and public profile. Source synchronization continues during this halt. Previous failed jobs still require audited administrator retry within the two-attempt budget.


## Parser compatibility revision R3

The semantic taxonomy/prompt job identity remains v1; parser revision app-parser-r3 is recorded in analysis results and durable validation policy. Protocol normalization is lossless and bounded: UTF8 BOM, one whole JSON markdown fence, standard text content parts, ASCII enum case/space normalization and exact registered UI labels. Arbitrary prose extraction, guessed enums and non-source evidence remain rejected. Diagnostics expose only fixed protocol categories, response/content lengths, usage counters, expected/received/accepted counts and fixed rejection counters; they never contain content, source/job IDs, quotes, provider response bodies, endpoint, key or private policy fingerprints.

A new parser/profile combination normally processes at most one previously queued item as its initial compatibility check. The probe identity is committed before marking provider access. Restart never selects a second new paid probe after an uncertain paid outcome. A valid committed probe is adopted after restart without another call. Systemic JSON/schema/ID/enum/evidence failure pauses further new jobs for that exact parser/profile, while source synchronization continues. Only the old generic invalid_ai_response cooldown may be bypassed for a new-parser repair; authentication/rate/timeout controls remain intact. There is no additional user diagnostic command or per-batch manual operation.

After a successful new-parser check, old invalid_ai_response jobs may be recovered once only if they still refer to the current source hash, have fewer than two attempts and have no human review. Attempts are retained; parser_recovery is audited per job/parser. Unknown paid outcomes, timeouts, processing jobs and human decisions are never recovered by this compatibility repair. Later batch size respects the configured output limit and observed safe usage; no provider configuration is overwritten. Existing raw records and source revisions are unchanged.
