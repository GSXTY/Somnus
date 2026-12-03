# Server feedback AI (optional)

Supports only OpenAI-compatible Chat Completions. Native provider protocols are not
automatically compatible. No paid provider or real model has been tested here.
Confirm exact base URL, model id, image support and optional parameters against the
provider's documentation. vision is an administrator declaration, not a capability test.
There is no retry or fallback provider. Default disabled; original accounts, SQL,
feedback and rules-only weekly reports remain unchanged.

Users explicitly send selected source/images to the external provider and review the
public draft before submitting an issue. AI never creates an issue or writes raw/images
to the feedback database. Provider/proxy/OS retention is separate; do not promise zero
infrastructure retention. No keys belong in desktop settings or public bundles.

## Private setup

From the upgraded gateway application directory, use its existing virtual environment:

    sudo install -d -m 700 /etc/somnus-gateway/feedback-ai
    sudo /opt/somnus-gateway/venv/bin/python -m tools.configure_feedback_ai --config /etc/somnus-gateway/feedback-ai/config.json --initialize-disabled
    sudo /opt/somnus-gateway/venv/bin/python -m tools.configure_feedback_ai --config /etc/somnus-gateway/feedback-ai/config.json --check

For real initial profiles, skip the disabled-file creation command and run it WITHOUT --initialize-disabled. The terminal reads keys with
hidden input and never prints them. Existing files are never replaced by this helper;
edit an existing file with a secure server editor then run --check. It prints only
PASS/FAIL, makes no network request, and does not validate billing/model compatibility.
Files must be ordinary files, mode0600 and owned by root or the gateway service user.
Symlinks, malformed optional configuration or insecure permissions disable AI only.

Example structure (placeholders; leave disabled until real configuration is complete):

    {
      "enabled": false,
      "active_profile": null,
      "profiles": [{
        "id": "provider-a", "label": "Provider A",
        "base_url": "https://YOUR-COMPATIBLE-ENDPOINT/v1",
        "model": "EXACT_MODEL_ID_FROM_PROVIDER",
        "api_key": "ENTER_ONLY_IN_PRIVATE_SERVER_FILE",
        "vision": false, "json_mode": false,
        "temperature": null, "max_tokens": 2200
      }]
    }

Set enabled=true only for real profiles. Active null remains disabled until an admin
selects a profile in Somnus. json_mode defaults false: enable only if response_format
json_object is supported. Output is strictly parsed regardless. temperature defaults
omitted, optional0..2; max_tokens defaults2200, optional64..4096 or null to omit.
Do not put secret keys into command arguments, terminal output or shell history.

Append only these lines to the existing gateway private environment file; never replace
that file or delete existing database/table/certificate/account settings:

    DATA_AGENT_GATEWAY_FEEDBACK_AI_CONFIG=/etc/somnus-gateway/feedback-ai/config.json
    DATA_AGENT_GATEWAY_FEEDBACK_AI_STATE=/var/lib/somnus-gateway/feedback-ai-state.json

Check actual service identity and paths first:

    sudo systemctl show somnus-gateway.service -p User -p Group -p WorkingDirectory -p ExecStart

If User=somnus, chown only the dedicated feedback-ai directory/files to that user;
directory0700/files0600. Do not change the existing service user. Blank User means root.
The state path is under the existing writable /var/lib/somnus-gateway, compatible with ProtectSystem=strict. The private /etc config directory only needs service read access.
Restart existing service after configuring; do not replace databases or certificates.

## Exact nginx draft location

Add an EXACT location = /api/feedback/ai/draft with all the same trusted proxy_pass,
authorization forwarding and proxy_ssl_* CA/name/verification settings as the existing
feedback location. Preserve upstream path forwarding; never disable TLS verification.
Inside only that location use:

    client_max_body_size 12m;
    client_body_buffer_size 12m;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 150s;
    proxy_send_timeout 150s;
    client_body_timeout 30s;

Keep HTTP/1.1 upstream where possible to avoid chunk buffering. No request-body logs.
Run nginx -t before reload. Default existing image6m location is insufficient for AI JSON.
The snippet reduces disk buffering; WAFs/proxies, swap and crash dumps can still retain
data. Review all infrastructure if memory-only handling is required.

Gateway authenticates before body read, allows two in-flight AI requests, max12MiB JSON,
four images each2MiB PNG/JPEG/WebP and text100000chars/400000UTF8bytes, validates images,
six provider calls/account/minute. Provider socket timeout60s, response256KiB, HTTPS only,
no proxy/redirect/TLS bypass/retry. Limits apply only to AI endpoints.

## API and fixed failures

Personal active sessions only, no legacy tokens:
GET /api/feedback/ai/status -> enabled,active_profile{id,label,model,vision}|null,profiles.
Only admins receive profiles; member profiles=[].
POST /ai/profile {profile_id} admin-only, returns full status; global persistent choice.
POST /ai/draft {raw_text,title?,product?,images:[{mime,data_base64}]} ->
draft{title,summary,product,category},profile{id,label,model,vision},warnings[].
No issue created. Existing calls finish with the profile captured when started.
Session is revalidated after completion; revoked sessions receive no draft.

Errors: ai_unavailable503,ai_busy429,rate_limited429,invalid_request400,
invalid_attachment415,image_too_large413,request_too_large413,
vision_not_supported400,ai_timeout504,ai_provider_failed502,invalid_ai_response502,
forbidden403,unauthorized401. No upstream response body/secret/raw is echoed.
