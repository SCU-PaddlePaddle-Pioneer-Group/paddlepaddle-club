# A 第二阶段先行交付：参赛路由保护与登录返回

基线：develop@9927c71。此批仅提供可接入组件与导航工具，没有实现或假定参赛者认证接口，尚未挂入 App.tsx。现有官网、赛事报名、管理员路由保持原有运行方式。

## 已交付

- `src/components/layout/ParticipantAccess.tsx`：检查身份、401 跳登录、服务错误重试、取消过期请求、真实退出反馈、参赛者身份与本人报名导航。
- `src/lib/participant-navigation.ts`：生成登录地址，解析成功后返回目标；允许指定比赛/指南/报名页面、本人报名列表，其他值返回赛事中心。
- 不使用 localStorage 伪造登录，不读取管理员会话，不请求未定稿的账号地址。

## B/C 接入约定

1. C 交付真实参赛者身份查询及退出接口，和管理员 Cookie/权限独立。B 提供稳定的模块级适配函数（不要在 render 中每次创建新函数），复用公共 apiRequest。查询适配函数接收 AbortSignal，返回 `{id, username}`；未登录抛出现有 `ApiError`（status=401），网络/5xx 必须保留错误类别。
2. B 交付 `/login`、`/register` 页面和 `/my/applications`、指南/申报页面。登录与注册相互跳转必须保留 returnTo 参数；成功后使用 `participantReturnFromSearch(location.search)` 得到目标，并 `navigate(target, {replace:true})`。HashRouter 示例为 `/#/login?returnTo=%2Fcompetitions%2F比赛ID`，不要把查询参数放到外层 URL。
3. A 在 App.tsx 中以 `<ParticipantAccess loadSession={真实适配函数} logout={真实适配函数}/>` 包住 `/competitions/:id` 及指南/报名子路由、`/my/applications`，保留 `/competitions` 公开。登录/注册路由放守卫之外，管理员路由不改。
4. 当前安全返回目标仅接受字母、数字、下划线、连字符组成的比赛 ID，与现有 UUID 一致。若 C 改成其他 ID 规范，先共同更新工具和安全测试，禁止直接放开任意 URL。
5. 本组件在受保护路径切换和重新加载时重新查询身份。受保护页业务请求中途 401，由 B 统一用安全登录路径跳转；此批不修改 B 的全局请求工具，避免混淆参赛者和管理员失效事件。

## 本批验证与剩余工作

已用临时浏览器测试和合成身份适配器验证：不安全返回地址被拒、回跳参数往返、刷新、401 保护、服务失败重试、无效身份拒绝、退出成功/失败、375px 布局。测试入口和数据仅在忽略的 .temp 中，不进入生产路由。前端 lint/build 检查另随本批执行。

真实登录、Cookie 隔离、PDF/材料页面、业务请求会话过期处理仍依赖 B/C/D。测试通过不代表真实账号联调完成。待这些就绪后由 A 接 App 并验收，不提前用占位登录拦住现有 Demo。

对应整体规划见 [phase2-development.md](phase2-development.md)。开发文档与云选型是此前已授权的未提交改动，保留；两份 C 文档的本地改动不属于本批，不修改、不提交。
