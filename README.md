# Netba Console 0.1.0

独立的全局身份管理控制台。八个原生多页面入口使用 NetbaUI 0.8.1，Rust 宿主运行 NetbaIAM 0.4.1 和独立 NetbaDB 0.7.2 目录。适用于开发、验收和受控的单机试用。

[架构和边界](docs/architecture.md) · [接口对照](docs/api-integration.md) · [构建与部署](docs/deployment.md) · [验收数据和截图](docs/acceptance.md)

## 第一次运行

在仓库根目录执行。使用 Node 24、pnpm 12.4.1、Rust 1.99、Git 和支持 `req -addext` 的 OpenSSL。需要读取锁定的 Git 依赖及包缓存或相应的下载权限。

```sh
pnpm install --frozen-lockfile
pnpm build
cargo build --locked --release
export CONSOLE_BIN=target/release/netba-console
./scripts/init.sh
"$CONSOLE_BIN"
```

初始化时为隔离的 `admin` 输入至少 15 个字符的测试密码，首次生成目录和自签名证书。打开 [本机 Console](https://127.0.0.1:8443/)，只在核对本地证书后访问。Ctrl+C 停止服务。后续直接运行 `target/release/netba-console`，无需再初始化。第二个终端可用 `pnpm dev` 监听页面和资源变化，刷新浏览器查看结果。

## 已接入

- 登录、当前用户、工作台、密码变更、退出和受限的站内返回。
- 用户搜索、排序、筛选、新增、改名、详情、停用与启用。
- 用户、角色、应用列表使用游标分页，支持上一页、下一页和切换每页条数。用户详情返回和刷新保留查询位置。用户列表与角色选项并行加载，角色名称可单独重试。
- 全局角色、成员关系、权限标识、按条增删授权和保存后回读。回读失败时保留草稿并暂停写入，使用“重新核对”检查剩余差异。
- 有权限时读写个人显示名称。注册、编辑和停用 OAuth 公共客户端。

当前宿主只针对新建的本机专用目录。没有引入租户策略、资源作用域编辑、令牌刷新、机密客户端注册或生产部署。用户目录依赖锁定版本的 IAM 全局身份查询接口。

## 验证

安装依赖和浏览器后，运行 `pnpm verify` 一次完成下列检查、构建、单测、集成和浏览器回归。脚本使用本次 release 构建和独立的临时目录，忽略外部 QA 服务设置。可用 `sh scripts/verify.sh --project=chromium` 限定浏览器。性能采集独立运行。

```sh
pnpm exec playwright install chromium webkit firefox
pnpm lint
pnpm build
pnpm test
cargo fmt --check
cargo build --release --locked
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
export CONSOLE_BIN=target/release/netba-console
pnpm integration
pnpm e2e
pnpm benchmark:directory
pnpm benchmark
node scripts/audit.mjs
```

集成测试还需要 Python 3。浏览器测试自动创建临时目录和随机测试身份，独立于手动初始化的目录。`pnpm benchmark:directory` 默认在临时 IAM 中创建 100 个测试用户，每类查询采样 20 次并输出耗时分位数，可用 `BENCH_USERS` 和 `BENCH_SAMPLES` 调整。

`pnpm benchmark` 会更新 `docs/cursor-measurements.json` 与 `docs/screenshots/`。真实浏览器流程使用临时 IAM。恢复场景单独加载构建产物并模拟接口响应，规模基准也会拦截指定请求。
