# 构建与部署

## 版本与构建

Node 24.22.3、pnpm 12.4.1、Playwright 1.56.1、Rust 1.99.0。编译器依赖 parse5 8.0.0、esbuild 0.25.12 和 lightningcss 1.30.2。私有包由 NetbaUI 0.8.1 的 `pnpm build` 和 `pnpm pack` 生成。源码、编译器和 dist 对应 `2e676a4f124b25e5dde976afd65f4ec37c1364ed`。没有发布到 registry。

```sh
shasum -a 256 vendor/*.tgz
pnpm install --frozen-lockfile
pnpm lint
pnpm build
node scripts/audit.mjs
```

归档 SHA-256 为 `8fc627b10518062ace04b9c0d6be3111a62c075b9ff9a09992596e8cfbad7c09`。锁文件另含 SHA-512。更新归档时换用带新摘要的文件名，更新 file 依赖并重建锁，防止本地安装复用同名旧内容。用空目录重建，比对所有输出文件。`netbaui.config.json` 选择严格检查、紧凑输出、完整样式和共享 ESM。开发时 `pnpm dev` 启动 watch，需另开宿主。

## 普通静态服务器

```sh
pnpm build
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

访问 [根路径登录页](http://127.0.0.1:8080/login.html)。只验证原生 HTML、表单校验和资源加载。子路径用以下独立目录。

```sh
web=$(mktemp -d)
pnpm exec netbaui build --base /console/ --out-dir "$web/console"
python3 -m http.server 8081 --bind 127.0.0.1 --directory "$web"
```

访问 [子路径登录页](http://127.0.0.1:8081/console/login.html)。保留 HTML 文件名、`scripts`、`styles` 和 `_netba` 相对结构，正确提供 JS 和 CSS MIME。不要使用统一 SPA 回退。缺失文件应返回 404。静态服务器本身不提供业务 API。完整联调需 HTTPS 同源宿主，在相同基路径提供 `api/v1/`。不要把源码、测试、数据目录或密钥放进静态根目录。

## Rust 同源宿主

```sh
pnpm build
cargo build --release --locked
export CONSOLE_BIN=target/release/netba-console
export CONSOLE_HOME=.local
export PORT=8443
export BASE=/
./scripts/init.sh
"$CONSOLE_BIN"
```

在根目录执行。初始化只面向不存在的新目录，生成 30 天自签名证书、签名材料和新的本地 IAM 目录。保管该目录，勿提交。初始化先在同级临时目录生成材料和数据，成功后才将目录改名为目标路径。密码过短等正常失败会清理临时目录，修正后可直接重试。已有目标会被拒绝。强制终止或断电后可能遗留 `<目录>.init.*` 或 `<目录>.init-lock`，确认无初始化进程并核对目标目录后再清理遗留项。浏览器访问 [本机根路径](https://127.0.0.1:8443/)。停止后可直接重启相同二进制。测试子路径时停止前一个进程并执行以下命令。

```sh
pnpm exec netbaui build --base /console/
BASE=/console/ PORT=8443 target/release/netba-console
```

使用 [带尾斜线的子路径](https://127.0.0.1:8443/console/)。恢复根部署可重新运行 `pnpm build`。`PORT` 决定服务地址和发行者，初始化和运行应一致。宿主读取进程工作目录中的 `dist`，按内容哈希缓存共享 JS，其余静态资源重新验证，API 使用 no-store。部署时整套替换资源，滚动更新应保留旧页面依赖的分块。没有二进制内嵌模式。

宿主为两类内容寻址的 JS 分块发送一年期 `immutable` 缓存头。原构建使用 `_netba/chunks/chunk-<8 位 Base32>.js`，NetbaUI 0.11.0 的 SWC 构建使用 `_netba/c/<12 位小写十六进制>.js` 或 `_netba/chunks/chunk-<12 位小写十六进制>.js`。SWC 文件名使用文件 SHA-256 的前 12 位。请保留这些路径给编译器使用，内容改变时更新文件名，禁止原地替换已发布的分块。HTML、入口 JS 和 CSS 仍使用 `no-cache`。此缓存规则同时支持仓库锁定的原工具链，无需更换已有开发依赖。

Cargo.lock 固定 NetbaIAM 的 Git revision 和 NetbaDB `63c7ebf1b1fbb0898ac0a347039495fd1c20a72d`。首次下载需要对应仓库的读取权限和 crates.io 访问或预热的 Cargo 缓存。本次使用同版本本地仓库和隔离缓存完成锁定构建。未验证无缓存公网下载。示例只绑定本机，未配置生产证书、外网代理、外部身份服务、数据备份或审计清理。
