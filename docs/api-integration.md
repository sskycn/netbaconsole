# NetbaIAM 接口对照

基于 NetbaIAM 0.4.1，提交 `788c29744d2c4ee0fe802b94fad035086fb5d64b`。参考上游 `crates/netbaiam-server/src/network/http` 和 `crates/netbaiam-core/src/identity.rs`，本地适配见 [api.rs](../host/api.rs)、[table.js](../src/scripts/table.js) 和 [api.js](../src/scripts/api.js)。

浏览器使用相对前缀 `api/v1/`。表中各行以该前缀为起点，默认对应 IAM 的 `/api/v1/`。`clients` 由宿主转到 IAM `/clients`。`directory` 与 `context` 是 Console 的 Rust 适配路由。ID 均按字符串传递。列表首批仅指定 `limit` 和查询条件。当 `has_more` 为真时，将 `next` 原样作为下一次请求的 `after` 并进行 URL 编码。标为实测的操作使用独立 NetbaDB 和真实服务。

|业务|操作或实际 API|请求|响应|授权|状态|
|---|---|---|---|---|---|
|登录|POST authentication/login|username、password|宿主返回 user，并设置访问 Cookie|IAM 认证|实测|
|当前用户|GET context，validate_primary_access_token、has_permission、roles_for_user|会话|id、username、roles、rights|当前身份|实测|
|退出|POST sessions/logout|空对象|204，清 Cookie|当前身份|实测|
|改密|POST credentials/password|current_password、new_password|清 Cookie 后重新登录|当前身份和原密码|实测|
|目录及工作台|GET directory → GET identities|limit、after、q、status、role、sort、order、include_total|rows、next、has_more，可选 total，成员信息按权限裁剪|R，角色筛选另需 P|实测|
|创建用户|POST directory，check_primary_access、create_user|username、password|201，id、username、status|M|实测|
|详情及改名|GET / PATCH identities/{id}|改名传 username|用户 ID、名称、状态|R / M|实测|
|状态|POST identities/{id}/activate 或 deactivate|空对象|操作结果，重新读取|M / D|实测|
|资料|GET / PUT / DELETE identities/{id}/profile|display_name，留空删除|资料或空响应|R / M / M|读写和清空实测|
|角色|GET / POST roles，GET / PATCH roles/{id}|游标或 name|roles 或角色记录|P|实测|
|成员|GET identities/{id}/roles，PUT / DELETE identities/{id}/roles/{role}|游标或空载荷|角色集合或操作结果|P|读取、分配和移除实测|
|权限|GET / POST permissions|游标或 name|permissions 或权限记录|P|读取、新增弹窗及重复名称实测|
|授权|GET roles/{id}/permissions，PUT / DELETE roles/{id}/permissions/{permission}|游标或空载荷|权限集合或操作结果|P|增删与回读实测|
|OAuth 客户端|GET / POST clients，GET / PUT / DELETE clients/{id}|游标、注册参数、metadata 与 options|clients、客户端或停用结果|C|公共客户端实测|

R 对应 `iam.identities.read`，M 对应 `iam.identities.manage`，D 对应 `iam.identities.disable`，P 对应 `iam.authorization.manage`，C 对应 `oauth.clients.manage`。角色本身、用户与角色关联、角色与权限关联分别处理。权限名首段仅作分组。树父节点只能展开或收起，提交只处理已知叶子 ID。搜索不改变未展示的选择。每次确认后冻结目标和差异，逐条写入，首次错误后停止后续写入。核对时以完整的当前授权为基线，只叠加未完成的操作。已确认写入的条目若被再次改变，列出冲突并要求重新选择。回读失败时禁止写入和撤销，“重新核对”只发 GET。草稿仅存于页面内存，离开时提示放弃。写入或核对遇到 403 进入只读。没有批量原子提交。

用户改名、角色改名、个人显示名称和客户端编辑在提交前检查是否已变更，仍存在检查和写入之间的并发窗口。上游没有用于这些操作的条件写版本。检测到过期时保留输入。单个用户的角色分配与移除串行执行，写成功后若详情加载失败，重试仅读取详情。未实现租户、资源范围及继承规则编辑、角色状态、密钥管理或协议登录流程。个人资料接口沿用管理权限，普通登录用户仍能看到用户名、角色并可改密。

## 游标与查询

- 用户目录支持用户名子串或精确用户 ID 搜索、账户状态和全局角色筛选。按 `id` 或 `username` 排序，`order` 可选 `asc` 或 `desc`。读取用户需要 R，筛选角色和返回 `roles` 还需要 P。工作台单独请求 `directory?limit=1&include_total=true`。
- 每页可选 10、20、50、100 条。NetbaUI 保存已访问页面的起始游标。搜索、筛选、排序或每页条数变化时清空历史，从首批开始。翻页失败可重试，成功前保留原 URL。旧版用户链接沿用有效的查询条件、`size` 和 `direction`，忽略页码。
- 用户列表 URL 和详情返回链接携带当前条件和 `after`。直接打开链接或刷新后没有上一页历史。此时点击上一页会先按相同条件反向查询，从当前边界取一批，再用返回的边界恢复原排序读取上一页。反向查询到头时省略 `after`。每次请求读取当前数据，跨请求的写入可能改变结果。
- 角色和客户端默认按 ID 从 IAM 分批读取。上游暂时只提供 ID 顺序，名称搜索按服务游标每批最多读取 512 条，按 ID 顺序搜索时找到下一条额外匹配即暂停。角色名称全局排序需遍历全部批次，按名称与 ID 确定稳定边界。服务仅接收原始游标。单次查询最多缓存 16384 条匹配记录，超限后只保留当前窗口需要的候选项，后续翻页从首批重新遍历。缓存仅在本页内复用，刷新、查询变化、当前页写请求、检测到 401/403 或收到其他标签页的成功写入通知后失效。其他管理端修改可通过刷新获取。自动遍历遇到空的中间批、无效行集合或重复游标会失败。
- 角色详情随可见记录变化。当前角色不在筛选结果中时选择首条，结果为空时清空详情。显式直达或刚保存的角色可在当页外显示，并提示其不在本页。切换中及读取失败时隐藏旧操作链接。
- 用户目录和角色选项独立读取。角色名不可用时显示 ID，重试只请求角色目录。URL 中的角色筛选仍传给 IAM，缺少所需权限时拒绝加载。用户角色选项和权限树仍需读取完整集合。

## 请求边界

- 同源 Fetch 传递 Cookie。宿主将 IAM 的主访问令牌放入 `__Host-netba`，使用 Secure、HttpOnly、SameSite=Strict 和根路径。没有持久化刷新令牌。宿主校验 Host，写请求还需同源 Origin 和 `X-Netba-Console: 1`。使用独立本机环境，不与其他服务共享相同主机的 Cookie 范围。
- 上游请求限时 18 秒，浏览器 20 秒。取消和过期读取不得覆盖当前页面。401 恢复允许的站内目标，登录和改密单独显示错误。403、404、409、429、5xx 和网络异常分别处理。写入结果不明时先核对，避免自动重放。
- `tests/integration.mjs` 在服务重启后验证目录、退出和低权限 403。`tests/flow.spec.mjs` 用真实用户、角色和客户端验证主流程。故障恢复、清 Cookie 和规模拦截只说明相应前端行为。
