> Administrator-maintained selection policy (current candidate): only admins
> may save common options. All actors, including admins, must select nonblank
> product/model, firmware, issue type, module and customer tier values from the
> current dictionary when creating or changing them. Optional blank values remain
> allowed. Unchanged historical values remain valid during edits, even if retired;
> existing client-ID replays also remain idempotent. `dictionary_options_enforced`
> is the explicit capability; new single-description forms stay disabled on older
> servers without it. The description is entered once; title/summary are derived
> for compatibility. Changing description also derives missing compatibility
> title/summary on edit; separate imported source text is preserved.

> Current candidate visibility policy: all authenticated team members may read
> visible feedback descriptions, UID/customer fields, raw source records and
> screenshots. Historical `private_*` field names remain for wire compatibility;
> they no longer indicate an owner-only reading policy. Login/native proof,
> withdrawal visibility, all write permissions, and CSV columns remain unchanged.
> Only the bound original importer prepares a local legacy dataset; other real
> accounts on the same server may read that existing copy without changing its
> owner or importing another copy. This supersedes older read-privacy descriptions
> below; it does not deploy the candidate to production.

# 结构化手动反馈候选

本轮只复用旧销售反馈工具的录入及看板需求，不执行旧服务，不读取／导入其
`feedback.db`、历史记录、图片或用户配置。新增反馈仍为手动路径，手机 App
反馈继续由服务器每日只读同步；没有人工 App JSON 导入入口。

## 录入、编辑与权限

新网关 overview 返回 `structured_feedback_supported: true`。字段缺失表示旧服务，
桌面必须保留旧普通提交界面，不能把新字段静默丢掉或伪称已支持。

手动 create 在原字段上增加可选 `structured`：

```text
feedback_date: YYYY-MM-DD
firmware_version: string (<=80)
issue_type: nonblank string (<=80; defaults suggest the original seven business labels)
user_uid: string (<=80，允许PA前缀，不转数字)
customer_name: string (<=120)
customer_tier: string (<=80)
channel: string (<=80)
description: string (<=256KiB UTF-8)
```

型号继续使用已有 `product`；提交人由真实 Somnus 登录身份决定，不接受伪造
reporter。业务日期、固件、业务分类、型号是团队共享字段；UID、客户、等级、
渠道、完整 description 只进入 owner/admin 的 `/raw` 私有投影 `structured`。

描述只需填写一次。界面可以生成可编辑的共享标题／摘要并要求审核；只有明确
`share_description:true` 时，服务器才允许从 description 生成缺省 summary/title。
单独导入的原始聊天 `raw_text` 与业务 description 独立保留，没有聊天时 raw_text
默认空，不复制一份 description 伪称聊天。`has_raw` 涵盖这两种原文存在情况。

顶层 `notes`、`resolution` 是团队可见的处理进展／处理结论（各最多4000字），
不能包含不宜共享的客户资料。填写这些备注不会自动把状态改为已解决。

`POST /issues/{id}/edit` 支持 `structured` 部分字段、title/summary/product、
notes/resolution。owner/admin 可编辑手动业务资料；负责人仅可编辑处理备注。
App 原始资料只读，但内部处理备注仍可跟进。编辑前值存入私有历史事件表，
不会抹掉原始描述。列表中处理文字为160字预览，标记
`processing_text_truncated`；详情读取完整值，编辑不能把列表截断值写回覆盖。

## 五种状态与统计

`new` 待处理、`in_progress` 跟进中、`resolved` 已解决、`deferred` 暂不处理、
`closed` 已关闭。状态接口为 `{status, reason?}`；暂缓／关闭必须给理由。
resolved_at 只表示真正 resolved，closed_at 只表示 closed；退货／停止跟进等
关闭不能算技术解决，归档仍是独立操作。理由保留在状态事件中。

- 活跃数：new + in_progress；暂缓独立列出。
- 高优未结案：P0/P1 且非 resolved/closed，包含 deferred。
- 结案率：(resolved + closed) / total；解决率：resolved / total。
- 平均解决天数：只计真正 resolved 且业务日期／解决时间可靠的样本。
  没有可靠样本返回 null；closed 不计入。

`date_basis=created` 默认按登记／纳入 Somnus 的时间，兼容旧流程；
`date_basis=feedback` 按业务日期。旧记录缺日期不伪填今天，也不悄悄用
created_at 代替，overview 给 `unknown_feedback_date_count`。App 仅在源
create_time 是有效原始日历日期时派生业务日，不用浏览器时区猜测。

固件、业务分类、提交人聚合与筛选共用数据库条件；列表状态组支持 active、
finished、open。管理员的 `top_uids` 明确区分 manual_uid / app_userid，未验证
映射不跨来源合并；普通成员没有这些私有标识统计。非管理员按UID／客户等级
筛选时只查自己的记录，不能探测他人私有数据。

## CSV 与兼容

`GET /issues/export.csv` 导出当前筛选的共享字段，而非当前分页。
最多1000行且4MiB，超过会明确要求缩小筛选。导出不含UID、客户资料、原始
description、App原文或图片链接；UTF-8 BOM，并防护公式前缀／控制符注入。
鉴权仍走现有桌面 native 门禁、真实账号网关及正常 TLS。

SQLite schema 6 保留迁移，仅在合成临时数据库验证；旧 payload hash、原文、
附件、历史周报不重写。旧三状态周报仍可读取，新周报区分五状态。
这是需要网关与桌面配套升级的候选，不代表旧生产服务器已具备能力。
本轮不部署服务、不创建 PR、不推送、不更新日常程序。


## Manual workflow extension (local review only)

The schema7 candidate adds an optional shared `structured.module` (80 characters),
module filtering and module aggregation. Existing private description, UID and
customer fields retain their existing permissions; shared CSV includes module,
never UID, customer identity, description or original chat. Reporter remains the
actual authenticated account, including when registering an older business date.
No historical records or images are migrated by this change.

`overview.manual_workflow_supported=true` is the explicit capability for the new
workflow. Missing/false means the desktop must disable new writes. The native
bridge also checks the capability before bulk changes, shared-option saves, and
creation with initial status/completion fields or a module. Existing basic manual
and chat submission remains compatible. The gateway and native bridge must be
upgraded together; this candidate does not deploy either to production.

List and CSV accept `sort=feedback_date_desc|feedback_date_asc|priority_asc|updated_at_desc`.
A missing sort retains the earlier created-at descending order. Unknown business
dates sort last in either direction; IDs break ties so unchanged pages are stable.
Sorting never substitutes registration time for an unknown business date.
Dashboard `date_basis=feedback` uses the business calendar day for trends and the
7-day window; the default created basis continues to use actual registration time.
Closed counts remain separate from genuinely resolved counts.

Creation accepts optional `status`, `reason`, `resolved_at` and `closed_at`.
`deferred` and `closed` require a shared reason. Completion timestamps are optional
integer Unix seconds: resolved_at only for resolved, closed_at only for closed,
not in the future or before the supplied business date. Omitted completion times
remain unknown/null, including historical closed records; registration time is
never invented as a historical completion. Later explicit status transitions use
the actual server event time. Retrying the same client ID with a different initial
workflow is a conflict, rather than overwriting the original registration.

`GET /api/feedback/options` returns `{options,can_manage}`. `options` contains all
five string-array keys: product_models, firmware_versions, issue_types, modules,
customer_tiers. Only an administrator may `POST` `{options}` to replace these
shared selection lists. Each list has at most 100 unique nonblank labels of 80
characters; the complete JSON is limited to 64KiB. Empty arrays are deliberate,
not a request to restore defaults. Defaults suggest the original seven issue
labels and leave the other lists empty. Removing an option never rewrites historical values or prevents notes being
updated on an older record. Only an administrator may add new labels to the
shared dictionary; arbitrary unconfigured values on create/edit return
`invalid_feedback_option`. Custom configured issue labels are supported end to end; workflow statuses
always remain the fixed five statuses. No customer names or UIDs are collected as
shared options.

`POST /api/feedback/issues/bulk` accepts:

```json
{"client_id":"a_unique_request_id_123","ids":["32_lowercase_hex_issue_id"],"action":"priority","changes":{"priority":"P1"}}
```

Actions and exact changes are `assign:{assignee_id:string|null}`,
`priority:{priority:P0|P1|P2|P3}`, `status:{status,reason?}`, and
`archive:{archived:boolean}`. Select 1–50 unique IDs. The response is
`{results:[{id,ok,error_code?}],succeeded,failed,replayed}`. There is no private
record content in per-item results. Every item checks current account, visibility,
withdrawal and operation permission; an assignee may change status, while owner
or admin may manage assignment, priority and archive. One inaccessible item does
not authorize or block another valid selected item. Reasons are mandatory for
closed/deferred, including in bulk operations. State changes retain audit events.

The request receipt is durable and scoped to actor plus client ID and exact
payload; replays do not repeat writes or timestamps. Changing the payload under
that ID returns conflict. Permission is rechecked even on receipt replays; the
receipt never restores lost access. Failed items remain failed for that receipt;
after correcting selection or permission, use a new request ID to try again.
Receipts are capped at 20,000; they are not silently expired or reused.

Issue-type and module aggregates return the top 20 nonblank labels.
`issue_type_other_count` and `module_other_count` count the remaining nonblank
records, so a chart must not claim its displayed slices cover every record.

The current review uses the existing entry 2 and original server account login.
An explicitly authorized profile-bound legacy copy is a separate local test setup
and is not part of this workflow. The separate sandbox launcher is not part of
this workflow. No production deployment or historical upload is performed.


## Version checks and stable native drafts

The schema8 candidate migrates existing rows by adding an integer `version`;
source payloads, business dates, owners, notes and image bytes are preserved.
A SQLite trigger increments the version when actual business fields change,
including source snapshot changes. It does not depend on second-resolution time.
`overview.version_conflicts_supported=true` advertises the protocol.

Native and HTTP `edit`, `status`, `manage`, and `withdraw` requests must include
`expected_version` from the record that the editor loaded. Missing preconditions
return `issue_version_required` (428); a stale version returns
`issue_version_conflict` (409), without overwriting content. Authorization is
checked first by the model. Direct trusted in-process jobs retain a documented
optional precondition default; every external HTTP/local-provider path forces
`require_version=True`, and the native bridge also rejects missing versions
before any transport, including against an older gateway. Old servers without
the capability cannot receive new versioned edits through the native bridge.

Bulk writes include `expected_versions:{issue_id:version}` covering selected IDs.
Each item checks permissions and version; conflicts are reported per item. An
identical durable client-ID receipt replay checks current permissions but does
not repeat writes or increment versions again. Creating a feedback record and
appending a screenshot retain their existing stable-client-ID retry semantics;
appending a screenshot does not require a text-editor version.

Administrator option saves may not clear `issue_types`; an empty required type
list is rejected with an explicit error before writing configuration. Historical
stored labels remain intact. This does not change ordinary member write ACLs.

The renderer origin may change ports on restart. Native overview therefore
supplies `draft_scope=sha256(verified_server_origin + newline + real_account_id)`;
the renderer must not substitute window.location, a random port or entered text.
Drafts persist in the actual profile, not renderer localStorage/IndexedDB.

Existing native feedback API prefix provides:

- `GET/PUT/DELETE /drafts/{key}`. PUT body is `{data,image_ids}`. GET/PUT return
  `{record:null|{schema:1,key,updated_at,data}}`. DELETE returns `{deleted:true}`.
- `PUT/GET /drafts/{key}/images/{image_id}`. PUT is a separate binary PNG/JPEG/WebP
  request of at most 5MiB and returns `{id,mime,bytes}`; GET returns image bytes.

Every draft request includes `X-Somnus-Feedback-Draft-Scope` matching trusted
native overview. Login/native proof, current identity and generation are checked
before reading input, before commit and before returning data. A changed scope
returns `draft_scope_changed`; it cannot save an old account's pending request
under the new account. There is no draft network transport or production upload.
JSON is bounded to 512KiB, each binary image to 5MiB, and the complete account/server
scope to 30MiB. Files use the current Windows user's private DACL (Unix0700).
Put images first, then atomically save the JSON manifest with referenced image
IDs; unreferenced images for that key are cleaned after save.

Restoring an edit preserves its original record version and user input. If the
server changed, the UI must offer an explicit comparison/reload step rather than
silently attaching the newest version to an old draft. A draft with no historical
version also requires an explicit latest-record review. Storage/authentication
failures must not erase the current in-memory draft. These are candidate-only
changes; no production gateway is deployed by this work.
