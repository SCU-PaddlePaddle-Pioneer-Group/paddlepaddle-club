# 赛事 Demo 接口契约 v0.3

更新：2026-11-30。B 维护；公开接口外层按会长最新约定统一为列表 `items`、单条/报名结果 `item`。已静态对照 C 分支提交 `3322669a1f1c787f9f830ee53ee54ac95089df4a` 的实际实现；运行验证结果另记在 B 交接文档。此文件取代 v0.1 的 `{data:...}` 草案，仓库其他旧文档若仍写 data，应由所属负责人更新。v0.3 保留第一阶段现有契约，并新增第 9 节第二阶段 v2 契约草案；未实现的接口和待确认值均有明确标注。

代码核对不等于全组验收。A 首页适配、A 的正式路由接入、D 管理页接接口和完整人工演示仍需各负责人确认。变更此契约必须同步 A/B/C/D。

## 1. 已统一的基础约定

| 项目 | 约定 / 实际实现 |
| --- | --- |
| 同源地址 | 前端请求 `/api`，开发时前端 3000 转发后台 3001 |
| 列表外层 | `{"items": [...]}`；空列表 `{"items":[]}` |
| 单条与报名外层 | `{"item": {...}}` |
| 例外接口 | health 返回 `{status:"ok"}`；login/me 返回 `{admin:{id,username}}`；logout 返回 `{ok:true}` |
| 错误 | `{"error":{"code":"业务代码","message":"可读提示"}}` |
| id | 非空字符串，C 新建记录使用 UUID；不要转换成数字 |
| 赛事排序 | 后台 `createdAt DESC, id ASC`；B 保留顺序，A 取前 3 条 |
| 报名管理列表排序 | C 当前为 `createdAt ASC, id ASC`，与赛事列表不同 |
| 时间 | 带时区 ISO 8601；后台保存规范化 UTC，页面显示北京时间 |
| 身份 | 普通报名无需登录；管理接口由 Cookie 会话鉴权，无普通用户注册 |

## 2. 数据字段与校验

比赛：`id,title,summary,rules,registrationDeadline,status,createdAt,updatedAt`。
状态：`draft | published | offline`。公开接口只返回 published；过期仍可查看。
公开响应另有 `registrationOpen` 布尔值，表示响应时后台判断的报名开放状态。前台提示/按钮不能替代提交时的后台校验；后台在 `now >= deadline` 时拒绝报名。

首页必需字段：`id,title,summary,registrationDeadline,status`，从公开列表取前 3 条。
规则为纯文本，保留换行，不渲染 HTML。

报名：`id,competitionId,name,email,status,createdAt`。公开报名成功回执只含 `id,competitionId,status,createdAt`，没有完整报名名单。
状态：`pending | confirmed | rejected`，提交默认 pending。
后台只接收 name/email；姓名去首尾空格后 1-80 字符，邮箱去空格/转小写后不超过 254 字符并校验格式。同赛事与规范化邮箱建立唯一约束。

管理编辑字段限制（C 当前实现）：title 1-120、summary 1-1000、rules 1-10000 字符，均 trim 后校验；截止时间必须含秒和时区。请求 JSON 上限 64 KiB。新建默认 draft，id/createdAt 不由前端指定。

## 3. 公开接口

### GET /api/health

成功 `200 {"status":"ok"}`；后台执行 SQLite 查询后返回，不是静态页面。数据库故障 `503 SERVICE_UNAVAILABLE`。

### GET /api/competitions

无请求体，本周全量列表。以下均为文档示例数据：

```json
{
  "items": [{
    "id": "11111111-1111-4111-8111-111111111111",
    "title": "接口示例比赛（非正式赛事）",
    "summary": "仅供联调",
    "rules": "个人报名。请阅读规则。",
    "registrationDeadline": "2026-11-20T10:00:00.000Z",
    "status": "published",
    "createdAt": "2026-11-10T02:00:00.000Z",
    "updatedAt": "2026-11-10T02:00:00.000Z",
    "registrationOpen": true
  }]
}
```

### GET /api/competitions/:id

成功 200，外层 `{"item": 上述单个比赛对象}`。id 需 URL 编码；不存在、草稿或下架均 `404 COMPETITION_NOT_FOUND`。

### POST /api/competitions/:id/registrations

```json
{"name":"演示同学","email":"demo@example.com"}
```

成功 201（数据库保存后才返回）：

```json
{
  "item": {
    "id": "22222222-2222-4222-8222-222222222222",
    "competitionId": "11111111-1111-4111-8111-111111111111",
    "status": "pending",
    "createdAt": "2026-11-10T03:00:00.000Z"
  }
}
```

字段错误 400；不存在/非公开 404；重复或截止 409。网络中断可能发生在保存之后，前端不得自动重试 POST 或断言未保存。先提示核实结果，再由用户决定重试。

## 4. 管理接口（D 对照接入）

所有管理写操作要求合法 Origin；除登录外要求会话。浏览器经同源 `/api` 携带 Cookie。密码/哈希不得出现在返回数据中。

| 方法与地址 | 请求 | 成功响应 |
| --- | --- | --- |
| POST /api/admin/login | `{username,password}`，只发送本人输入，不写进源码 | 200 `{admin:{id,username}}`，后台设置 HttpOnly Cookie |
| GET /api/admin/me | 无 | 200 `{admin:{id,username}}` |
| POST /api/admin/logout | 无 | 200 `{ok:true}`，清会话/Cookie；失效时 401 并清 Cookie |
| GET /api/admin/competitions | 无 | 200 `{items:[比赛对象]}`，包含各状态 |
| POST /api/admin/competitions | `{title,summary,rules,registrationDeadline}` | 201 `{item:比赛对象}`，初始 draft |
| PATCH /api/admin/competitions/:id | 非空的允许字段子集，含可选 status | 200 `{item:更新后的比赛对象}` |
| GET /api/admin/competitions/:id/registrations | 无 | 200 `{items:[报名对象]}`，仅管理员可见 name/email |
| PATCH /api/admin/registrations/:id | `{status:"confirmed"}` 等合法状态，仅一个字段 | 200 `{item:更新后的报名对象}` |

PATCH 比赛允许 title/summary/rules/registrationDeadline/status；不能删除比赛，使用 offline。
管理员初始化由 C 的命令完成，不做管理员注册/找回密码。

## 5. 错误代码（已与 C 源码核对）

```json
{"error":{"code":"DUPLICATE_REGISTRATION","message":"该邮箱已报名此比赛"}}
```

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | VALIDATION_ERROR | 字段、格式、非法状态或无效 JSON |
| 401 | INVALID_CREDENTIALS | 登录账号或密码错误 |
| 401 | UNAUTHENTICATED | 管理会话缺失/失效 |
| 403 | ORIGIN_NOT_ALLOWED | 管理写请求来源不允许 |
| 404 | COMPETITION_NOT_FOUND / REGISTRATION_NOT_FOUND / NOT_FOUND | 记录不可见、不存在或未知接口 |
| 409 | DUPLICATE_REGISTRATION / REGISTRATION_CLOSED | 重复报名或截止 |
| 413 | PAYLOAD_TOO_LARGE | JSON 请求体超过限制 |
| 429 | RATE_LIMITED | 登录失败次数超过窗口限制 |
| 500 | INTERNAL_ERROR | 通用内部错误，不向前台泄漏内部细节 |
| 503 | SERVICE_UNAVAILABLE | 健康检查中数据库不可用 |

前端本地产生 NETWORK_ERROR、TIMEOUT、INVALID_RESPONSE、INVALID_RECEIPT。PREVIEW_ONLY 仅用于开发预览阻止写入，不在 C 后台实现。D 可按 code 映射提示，不匹配 message 文案。

## 6. B 公共工具：返回完整响应，不再拆 data

```ts
const response = await apiRequest<{ items: Competition[] }>('/competitions')
const items = response.items
const detail = await apiRequest<{ item: CompetitionDetail }>('/competitions/' + encodeURIComponent(id))
const item = detail.item
```

管理登录调用 `apiRequest<{admin:Admin}>('/admin/login',{method:'POST',body:credentials})`，成功后由 D 使用 `response.admin`。退出读取 `response.ok`。工具也支持 204，但 C 当前 logout 返回 200。

工具固定同源 Cookie、JSON 请求、no-store、10 秒默认超时，可传 signal 取消，不自动重试写请求。管理请求 401（排除 /admin/login）触发 `ADMIN_UNAUTHORIZED_EVENT`，D 的受保护页面清除登录显示并转登录；登录凭据错误留在登录页。事件不代替后台鉴权。

## 7. 代理、Windows 启动与实际联调

B 前端根目录：Node 22.13 或更新兼容版本，`npm.cmd ci`；复制 `.env.example` 为 `.env.local`（已有文件保留其他配置），设置 `API_PROXY_TARGET=http://127.0.0.1:3001`；`npm.cmd run dev`，前端默认 3000 且占用时明确失败，不静默改端口。修改代理环境变量后重启前端。

C 的完整步骤以该提交 `server/README.md` 为准（文中的个人绝对目录需替换为本人目录）：进入 server → `npm.cmd ci` → 首次复制 `.env.example` 为 `.env` → 本机生成 SESSION_SECRET 并写入，勿分享 → `npm.cmd run db:migrate` → 需要管理功能时 `npm.cmd run db:create-admin` 交互创建管理员 → `npm.cmd run dev`。校验 `npm.cmd test`、`npm.cmd run build`；生产模式 build 后 `npm.cmd start`。默认 SQLite 文件 server/data/club.sqlite，不注册数据库平台。

联调检查 `http://localhost:3000/api/health` 应返回上述 health JSON，而非 HTML/404。代理不改 Origin/Host，C 默认允许 localhost:3000 和 127.0.0.1:3000；其他端口须共同配置 ALLOWED_ORIGINS。HTTPS 部署再启用合适 Cookie 安全配置，不把秘密放在 VITE_* 中。

## 8. 模拟数据、边界与验收

开发预览现在复用 develop 中 D 提供的 `src/mocks/competitions.ts`，只显示 published 样本，按同一排序读取；不再另造一套公开赛事样本。样本字段可共用，但样本规则中“组队、作品、OJ”等文字不扩展本周产品范围，由 D 后续调整样本文案。真实接口接通后页面数据以后台为准。

开发预览入口 `/src/pages/competitions/__dev__/preview.html?source=sample#/competitions`。sample 只用于布局测试，所有写入明确拒绝；source=live 请求真实 /api，不拦截或造成功。生产入口不导入 __dev__。

A 负责把首页适配层的 data 改为 items，并接入 B 组件；B 不直接改 A 文件。D 负责管理页真实接口和登录失效流程。联调必须核对返回编号与 SQLite 记录一致，重复/截止/下架由后台拒绝，并重启后确认比赛、报名及处理状态保留。自动检查不替代本人及 A 的最终验收。

## 9. 第二阶段 v2 API 契约草案（M0 待确认）

本节把第二阶段需要统一的接口细节收敛为一套建议值，供 A/B/C/D 在 M0 评审。除参赛者认证外，这些接口目前是契约草案，不代表后台已实现。材料类别及限制、报名字段、保留周期等业务输入仍需负责人确认；下文标为“建议默认”的值在确认前不得视为已批准的生产限制。

### 9.1 通用约定、分页与错误

- v2 JSON 接口统一使用 UTF-8 JSON；成功单条为 `{"item":...}`，列表为 `{"items":[...],"pagination":...}`。空资源用 `item:null`，不把不存在的空态伪装成 404。
- 所有 v2 接口使用参赛者或管理员各自的会话。参赛者使用 `/api/auth/*`；参赛者数据接口使用 `/api/v2/*`；管理接口使用 `/api/admin/v2/*`。Cookie 会话由浏览器同源携带，绝不从请求体传 session ID。
- 列表统一使用页码，不使用游标：`page` 为从 1 开始的正整数，默认 `1`；`pageSize` 默认 `20`，范围 `1..100`。非法值返回 `400 VALIDATION_ERROR`。响应示例：

```json
{
  "items": [],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 0,
    "totalPages": 0
  }
}
```

`total` 是应用过滤条件后的总条数，分页前统计；`totalPages` 为 `ceil(total / pageSize)`，空结果为 `0`。列表排序必须稳定：申报按 `submittedAt ASC, id ASC`，本人记录按 `updatedAt DESC, id ASC`；具体字段为空时排在末尾。

第一阶段 `/api/*` 的现有错误码保持不变。v2 错误统一为 `{"error":{"code":"...","message":"..."}}`；409 可附加 `details`。建议固定映射如下：

| HTTP | code | message |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | `请求字段无效，请检查后重试` |
| 401 | `UNAUTHENTICATED` | `请先登录` |
| 403 | `FORBIDDEN` | `无权访问该资源` |
| 404 | `COMPETITION_NOT_FOUND` | `赛事不存在或不可访问` |
| 404 | `APPLICATION_NOT_FOUND` | `申报不存在或不可访问` |
| 404 | `FILE_NOT_FOUND` | `文件不存在或不可访问` |
| 404 | `NOT_FOUND` | `请求的接口不存在` |
| 409 | `REVISION_CONFLICT` | `数据已被其他操作更新，请刷新后重试` |
| 409 | `IDEMPOTENCY_KEY_REUSED` | `幂等键已用于不同请求` |
| 409 | `APPLICATION_STATE_CONFLICT` | `当前申报状态不允许此操作` |
| 409 | `MATERIAL_REQUIREMENTS_LOCKED` | `已有正式提交，材料要求已锁定` |
| 409 | `CATEGORY_IN_USE` | `该材料类别仍有文件，不能删除` |
| 409 | `DUPLICATE_APPLICATION` | `该赛事已存在申报` |
| 413 | `FILE_TOO_LARGE` | `文件超过该类别允许的大小上限` |
| 413 | `PAYLOAD_TOO_LARGE` | `请求内容过大` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | `文件格式或文件内容不符合该类别要求` |
| 429 | `RATE_LIMITED` | `请求过于频繁，请稍后重试` |

限流响应包含正整数秒数的 `Retry-After`。404 对无权读取的资源也使用相同响应，避免泄露资源是否存在。

### 9.2 状态、字段与并发控制

申报对象的状态分开表达：

| 字段 | 英文枚举值 | 含义 |
| --- | --- | --- |
| `submissionState` | `draft`, `submitted` | 草稿或已正式提交 |
| `reviewState` | `not_submitted`, `pending`, `returned`, `approved`, `rejected` | 未送审、待审核、退回补正、通过、拒绝 |

新建草稿为 `draft/not_submitted`；正式提交为 `submitted/pending`；审核退回时仍为 `submitted/returned`；参赛者开始补正后变为 `draft/returned`；补正并重交后变为 `submitted/pending`，同时清空当前 `reviewNote`（历史意见保留在审计记录中）。`approved` 和 `rejected` 是终态，v2 不提供修改或再次审核入口；如需重开，须另行定义管理员操作和审计规则。正式提交后的普通编辑被拒绝，只有 `returned` 且未过截止时间时可以修改。

`revision` 是申报的正整数版本，从 `1` 开始。每次成功的草稿内容修改、文件完成/删除、首次提交、退回后重交或审核决定均递增一次；读取、失败请求和内容未改变的更新不递增。创建上传意图只校验版本，不递增。所有修改申报的请求都在 JSON body 中带当前 `revision`；不存在申报时创建草稿不传 `revision`。审核与提交都要求传当前版本。版本冲突返回：

```json
{
  "error": {
    "code": "REVISION_CONFLICT",
    "message": "数据已被其他操作更新，请刷新后重试",
    "details": { "currentRevision": 4 }
  }
}
```

正式提交另要求 `Idempotency-Key` 请求头（16–128 个可打印 ASCII 字符）。键在“用户＋申报＋提交端点”范围内保存 24 小时；同键同请求重放首次响应，不重复提交；同键不同请求返回 `409 IDEMPOTENCY_KEY_REUSED`。没有幂等键返回 `400 VALIDATION_ERROR`。`revision` 负责并发控制，幂等键负责网络重试，两者不能互相替代。

### 9.3 参赛者赛事详情、指南与申报

参赛者认证现有接口为 `POST /api/auth/register`、`POST /api/auth/login`、`GET /api/auth/me`、`POST /api/auth/logout`；成功身份外层为 `{"user":{"id":"...","username":"..."}}`，管理员身份仍为 `{"admin":...}`。

`GET /api/v2/competitions/:id` 要求参赛者登录，成功 `200`：

```json
{
  "item": {
    "competition": {
      "id": "11111111-1111-4111-8111-111111111111",
      "title": "接口示例比赛",
      "registrationDeadline": "2026-12-01T00:00:00.000Z"
    },
    "materialRequirements": [
      {
        "categoryId": "33333333-3333-4333-8333-333333333333",
        "name": "申报书",
        "description": "",
        "minFiles": 1,
        "maxFiles": 1,
        "allowedExtensions": ["pdf"],
        "maxBytes": 26214400,
        "sortOrder": 0
      }
    ],
    "guide": {
      "available": true,
      "fileId": "44444444-4444-4444-8444-444444444444",
      "fileName": "参赛指南.pdf",
      "size": 1048576,
      "updatedAt": "2026-11-30T12:00:00.000Z",
      "accessUrl": "/api/v2/competitions/11111111-1111-4111-8111-111111111111/guide/content"
    }
  }
}
```

详情一次返回材料要求和指南元信息；不会包含云对象键或公开下载链接。没有指南时 `guide` 为 `{"available":false}`。`GET /api/v2/competitions/:id/guide` 返回相同指南元信息；实际内容由受保护的 `GET /api/v2/competitions/:id/guide/content` 提供。

管理员通过 9.6 节的比赛级上传流程上传或替换指南；指南上传不关联参赛者申报。上传完成并通过校验后立即生效，不另设“发布”接口；上传或校验失败时，已有指南继续可用。

`GET /api/v2/competitions/:id/application` 返回 `200 {"item":null}` 表示尚未创建；存在时 `item` 是申报对象。`PUT` 保存本人草稿，请求只允许已约定的报名字段：

```json
{
  "revision": 2,
  "fields": {
    "name": "演示同学",
    "contact": "demo@example.com",
    "workTitle": "示例作品"
  }
}
```

首次创建时省略 `revision`，返回 `201 {"item":{...,"submissionState":"draft","reviewState":"not_submitted","revision":1}}`；更新时必须提交当前 `revision`，成功返回 `200 {"item":...}`。`fields` 的具体键、必填和长度须在 M0 根据实际报名表确认；服务器拒绝未确认字段，不接受任意额外属性。

`GET /api/v2/me/applications` 支持 `page/pageSize`，只返回本人记录，列表项含 `id,competitionId,competitionTitle,submissionState,reviewState,revision,submittedAt,updatedAt,reviewNote`。不提供按姓名或邮箱查询。

### 9.4 提交、审核与管理列表

`POST /api/v2/applications/:id/submit` 请求体为 `{"revision":2}`，并带 `Idempotency-Key`。服务器事务内校验截止时间、报名字段、所有必需类别及 ready 文件归属；成功 `200 {"item":申报对象}`，设置 `submissionState:"submitted"`、`reviewState:"pending"`、`submittedAt`，并递增 revision。校验未通过返回 `400 VALIDATION_ERROR`，不得产生部分提交。

`GET /api/admin/v2/competitions/:id/applications?page=1&pageSize=20` 使用上文分页。参赛者申报列表项额外含材料齐全情况：

```json
{
  "id": "申报ID",
  "origin": "participant",
  "userId": "参赛者ID",
  "submissionState": "submitted",
  "reviewState": "pending",
  "revision": 3,
  "materialCompleteness": {
    "complete": false,
    "categories": [
      {
        "categoryId": "类别ID",
        "name": "申报书",
        "requiredCount": 1,
        "actualCount": 0,
        "missingCount": 1,
        "missing": true
      }
    ]
  }
}
```

`requiredCount` 等于该类别的 `minFiles`；`actualCount` 只统计当前草稿/提交版本内状态为 `ready` 的文件；`missingCount=max(0,requiredCount-actualCount)`。`complete` 表示所有类别的 `missingCount` 均为 0。

历史匿名报名不迁移、不自动认领，在该管理列表中以联合列表项显示：`origin:"legacy_anonymous"`、`userId:null`、`legacyStatus` 为原记录的 `pending|confirmed|rejected`、`materialCompleteness:null`，并保留原报名 ID、姓名和邮箱（仅管理员可见）。UI 显示“历史匿名报名”；v2 申报/审核操作不接受 legacy 项 ID。列表分页的 `total` 包含两类记录。

`PATCH /api/admin/v2/applications/:id/review` 请求：

```json
{
  "revision": 3,
  "verdict": "returned",
  "reviewNote": "请补充签字页后重新提交。"
}
```

`verdict` 仅允许 `approved|rejected|returned`。`reviewNote` 可为空但最多 2000 个 Unicode code point；`returned` 和 `rejected` 必须填写非空意见，`approved` 可选。`revision` 必填。仅 `reviewState:"pending"` 可审核；有效决定写入审计记录并递增 revision。两个管理员并发时，先成功者更新版本，后提交的旧 revision 返回 `409 REVISION_CONFLICT` 和 `details.currentRevision`；非 pending 状态返回 `409 APPLICATION_STATE_CONFLICT`。已通过/拒绝不允许再次修改。

### 9.5 材料要求配置

`PUT /api/admin/v2/competitions/:id/material-requirements` 是**整组替换**，请求为 `{"revision":1,"items":[...]}`；成功 `200 {"items":[...],"revision":2}`。`revision` 是材料要求组版本，首次配置时省略且版本从 1 开始，后续更新必填并递增版本。数组顺序就是 `sortOrder`。新类别省略 `categoryId`，由 C 生成小写 UUID v4；更新已有类别必须传原 `categoryId`，前端不得自造或修改 ID。整组中遗漏的既有类别视为删除；若仍有文件引用则拒绝并返回 `409 CATEGORY_IN_USE`。

每项允许字段：

| 字段 | 规则 |
| --- | --- |
| `categoryId` | 可选；仅已有类别更新时提供，服务端生成 UUID v4 |
| `name` | 必填，trim 后 1–80 个 Unicode code point |
| `description` | 可选，最多 500 个 Unicode code point，缺省为空字符串 |
| `minFiles` | 必填整数 `0..20`；大于 0 即必交 |
| `maxFiles` | 必填整数，`minFiles..20` |
| `allowedExtensions` | 必填且非空；小写扩展名白名单，无点号，不重复 |
| `maxBytes` | 必填正整数；不能超过系统硬上限 300 MiB |

扩展名由服务端映射 MIME，客户端 MIME 仅作提示，不作信任依据。首版要求校验文件头/结构：PDF 检查 `%PDF-`；DOCX 检查 ZIP 容器及 OOXML 必需项；MP4 检查 `ftyp` box；PNG/JPEG 检查各自文件签名。扩展名、声明 MIME、实际签名/结构任一不匹配均拒绝，返回 `415 UNSUPPORTED_MEDIA_TYPE`。

已有任一正式提交后锁定该赛事材料要求整组；之后 PUT 返回 `409 MATERIAL_REQUIREMENTS_LOCKED`，不得静默覆盖或删除。建议错误形态：

```json
{
  "error": {
    "code": "MATERIAL_REQUIREMENTS_LOCKED",
    "message": "已有正式提交，材料要求已锁定"
  }
}
```

下列仅为 M0 评审用的**建议默认值**，不是已确认的业务规则：申报书 `pdf|docx`、每份 50 MiB、1 份；视频 `mp4`、每份 300 MiB、最多 1 份；补充材料 `pdf|docx|png|jpg|jpeg`、每份 20 MiB、最多 5 份。每类 `minFiles` 由赛事负责人确认，不根据示例自动设置必填；正式上线前必须确认总存储/并发配额与运营预算。

### 9.6 上传、完成、删除与访问

#### 管理员上传或替换比赛指南

指南是比赛级文件，不属于任何参赛者申报。上传采用“申请意图 → 传输 → 完成校验并生效”流程；所有端点要求管理员会话。只接受 PDF，文件大小不得超过系统硬上限 300 MiB。上传新指南期间，参赛者仍可访问当前已生效的指南。

1. `POST /api/admin/v2/competitions/:id/guide/uploads` 申请上传意图，请求：

   ```json
   {
     "originalName": "参赛指南.pdf",
     "size": 1048576,
     "contentType": "application/pdf"
   }
   ```

   成功 `201`：

   ```json
   {
     "item": {
       "id": "文件ID",
       "status": "pending",
       "uploadMethod": "PUT",
       "uploadUrl": "/api/admin/v2/guide-uploads/文件ID/content",
       "requiredHeaders": { "Content-Type": "application/pdf" },
       "expiresAt": "2026-11-30T12:05:00.000Z"
     }
   }
   ```

   `size` 和 `contentType` 仅用于预检，完成时以服务端实测为准；上传意图 5 分钟过期。

2. `PUT /api/admin/v2/guide-uploads/:id/content` 向意图返回的地址传输原始字节流，按上限流式接收，不接受 JSON/base64；成功 `204`。

3. `POST /api/admin/v2/guide-uploads/:id/complete` 无需客户端提供大小/MIME。服务端检查意图、实际大小及 PDF 文件签名/结构；成功 `200` 后，原子地将此文件设为该赛事当前指南：

   ```json
   {
     "item": {
       "available": true,
       "fileId": "文件ID",
       "fileName": "参赛指南.pdf",
       "size": 1048576,
       "updatedAt": "2026-11-30T12:00:00.000Z"
     }
   }
   ```

   此时即为发布，无额外发布按钮或发布端点。替换时，只有新文件完成校验后才切换当前指南；失败或过期不会影响旧指南。新指南通过现有参赛者指南详情和内容接口读取。

上传意图与完成请求使用 JSON API 工具；字节传输的 `PUT` 使用原始 `File`/`Blob` 请求，不经过 JSON `apiRequest`。指南文件校验失败返回 `415 UNSUPPORTED_MEDIA_TYPE`，超过上限返回 `413 FILE_TOO_LARGE`。

#### 参赛者申报材料上传

以下流程校验参赛者登录身份、本人申报、类别、截止时间、数量/容量额度和文件状态。

1. `POST /api/v2/applications/:id/uploads` 请求：

   ```json
   {
     "revision": 2,
     "categoryId": "33333333-3333-4333-8333-333333333333",
     "originalName": "申请材料.pdf",
     "size": 1048576,
     "contentType": "application/pdf"
   }
   ```

   成功 `201 {"item":{"id":"文件ID","status":"pending","uploadMethod":"PUT","uploadUrl":"/api/v2/files/文件ID/content","requiredHeaders":{"Content-Type":"application/pdf"},"expiresAt":"2026-11-30T12:05:00.000Z"}}`。size/contentType 是预检提示，完成时仍以服务器实测为准。意图 5 分钟过期；重复创建不能突破类别数量或配额。

2. `PUT /api/v2/files/:id/content` 是传输端点（由上传意图返回）。请求体为原始字节流，按意图大小上限流式接收，不接受 JSON/base64；成功 `204`。本地存储和生产对象存储对 API 调用方保持相同契约。

3. `POST /api/v2/files/:id/complete` 无需客户端提供大小/MIME，服务器检查对象实际存在、大小、签名/结构、扩展名及归属。成功 `200`，`applicationRevision` 为文件完成后最新申报版本：

   ```json
   {
     "item": {
       "id": "文件ID",
       "status": "ready",
       "originalName": "申请材料.pdf",
       "size": 1048576,
       "contentType": "application/pdf",
       "categoryId": "33333333-3333-4333-8333-333333333333",
       "applicationRevision": 3
     }
   }
   ```

   不合格对象不得标为 ready，也不能提交或访问；过期/失败的暂存对象按清理策略删除。

4. `DELETE /api/v2/files/:id` 无请求体，仅可删除本人草稿中的 pending/ready 文件；成功 `200 {"ok":true,"applicationRevision":4}`，版本为删除后的申报版本。已被正式提交版本引用的文件返回 `409 APPLICATION_STATE_CONFLICT`，不能删除。

5. `GET /api/v2/files/:id/access?disposition=inline|attachment` 返回 `200 {"item":{"url":"/api/v2/files/文件ID/content?disposition=inline","expiresAt":null,"contentType":"application/pdf","size":1048576,"rangeSupported":true}}`。访问 URL 是同源受保护地址，不是签名 URL；每次实际读取时重新鉴权并校验归属，因此会话撤销后立即失效。`disposition` 缺省 `attachment`，仅 PDF/浏览器安全允许的类型可 `inline`。

文件正文由 `GET /api/v2/files/:id/content?disposition=inline|attachment` 受保护地流式返回；必须支持单段 HTTP `Range` 请求（`206`、`Content-Range`、`Accept-Ranges: bytes`），无效范围返回 `416`。同源部署不需额外开放 CORS；跨源只允许配置的精确来源和 credentials，禁止 `*`。设置安全的 `Content-Type`、`Content-Disposition`、`X-Content-Type-Options:nosniff`，不得泄漏对象存储键。指南 PDF 使用相同访问策略和 Range 行为。

### 9.7 尚需 M0 负责人确认

本节建议值已覆盖分页、错误文案、幂等/revision、状态枚举及转换、categoryId、配置锁定、legacy 展示、材料齐全度、审核体、材料配置、详情/空态、上传接口、文件签名校验与访问方式。进入联调或生产前，仍须 A/B/C/D 明确认可报名字段、各材料类别/必填性、上述文件默认额度和存储预算；确认后由 C 实现并用 B/D 联调样例验证。不可将“文档已写明”误认为“代码已实现”。
