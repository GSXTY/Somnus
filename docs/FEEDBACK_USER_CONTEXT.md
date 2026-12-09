# Feedback user and product context

The native `POST /api/assistant/app-feedback/v1/user-context` endpoint adds bounded read-only context to App feedback. It accepts only `{uids: string[]}` (1–25 distinct canonical decimal strings) and requires the current `X-Somnus-Viewer-Scope`. It does not accept SQL, column names or caller URLs.

## Authorization and privacy

The native desktop proof, desktop login, current account session and routing identity are checked before/after the request. Queries use the existing authenticated server SQL interface and its SQL roles/table allowlist. Reading feedback or having an admin label does not grant SQL access. Authentication failures remain 401, SQL authorization failures 403, and changed identities 409. Responses use `Cache-Control: no-store`.

The existing handling lifecycle stays separate: resolving still requires an assigned responsible user or administrator and a real processing result. Showing a disabled resolved intent in a status menu explains these requirements; it does not add server permissions.

The internal workflow explicitly exposes full `email` and `phone` only under `contacts.version: 2`, `can_view: true` and `can_view_full: true`. Legacy `*_masked` fields stay null. The adapter does not write contact values to logs, AI requests or persistent caches. Client state must be isolated by viewer scope and discarded on identity changes.

## Fixed source projection

There are at most three fixed SELECT queries, each capped at 200 rows: `app_user` (ID, email, phone, language), `device_binding` (ID, userid, proid, binding_date, pro_type), and the referenced `product_info` rows (id, pi_code, device_type, model_code, device_serial, sn, HEX(fw_version)). Authentication fields and the unrelated app_user_info/app_user_bind tables are excluded. IDs are cast to text before JSON serialization, preserving integer precision.

Account language is an untranslated source code. A product display name comes only from nonempty `product_info.device_serial`, with an explicit source marker. `sn` remains the separate SN field; neither model_code, firmware nor a numeric device type is guessed to be a specific model. The UI's only confirmed family fallback is exact type `46` → YA46 series; other types retain their code. Product-table type takes precedence over binding type, without merging conflicting values. Binding rows may include historical rebindings and do not establish the current device or a feedback-time snapshot.

Firmware is queried as HEX and decoded with strict UTF-8 and control-character checks; invalid bytes remain a local decoding failure. Raw feedback and its AI/handling state are never modified.

## Completeness and data boundaries

Returned SQL's effective LIMIT is used to detect lower server row caps. Reaching that cap, an explicit truncation flag, or an unverifiable cap produces an incomplete result; omitted users are not falsely labelled nonexistent. Null association keys and invalid optional display values affect only their attributable UID/section. Other users retain valid context. Envelope errors, foreign identities, malformed nonempty keys and SQL permission failures remain fail-closed.

Partial sections carry only fixed diagnostic reason codes. Aggregate diagnostics contain stage/reason/count, with no identifiers, contact values, raw SQL or upstream error body. Source-field absence, incomplete data and failed queries are distinct UI states.

## Reproducible checks

```sh
python -B -m unittest tests.test_feedback_user_context_independent tests.test_feedback_user_context_edges_independent
```

Tests create isolated SQL fixtures, validate all templates through the real MySQL AST guard, execute an explicitly equivalent SQLite dialect, and exercise the registered native route. They cover permissions, late identity changes, full-contact capability, precision, nullable/dirty records, three-user partial batches, missing accounts, effective-limit clamping and product display provenance. These checks do not claim live MySQL or production-server verification.
