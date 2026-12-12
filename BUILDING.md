# 构建天启桌面壳

源码快照版本为 `1.0.34`。目录 `source/pideck-ayu` 保留现有构建入口。使用 Node.js 22.23.3 和 npm 11.6.2，从副本根目录运行以下 PowerShell 命令。

```powershell
$env:PIAGENT_HOME = (Get-Location).Path
$env:PIAGENT_ISOLATED_PROFILE = '1'
Set-Location source/pideck-ayu
npm ci --ignore-scripts
npm run typecheck
npm run build
```

构建结果位于 `source/pideck-ayu/out`，包含 Electron 主进程、预加载代码与桌面界面。Windows x64 壳打包可继续运行 `node node_modules/electron/install.js` 和 `npm run pack`。如果系统需要补充本机原生依赖，请使用相应依赖的官方预构建说明。

## 运行

完整桌面产品需要在所选数据目录准备独立的官方 Pi 运行时和 Node。Pi 的配置、模型、账号、项目和会话保存在运行目录之外的用户数据中。完整安装版与更新地址请从 [产品网站](https://deveuper.github.io/Pi-DeveAgent/) 获取。

源码依赖由锁文件指定。工作台以 subprocess RPC 连接 Pi，其他后端适配源保留其接口对应的依赖。上游二进制、私有应用资料、历史会话和本机路径都不属于发行源码。

## 协作扩展

本仓库包含安装包中 Boss 与 MoA 的本地适配层源码。运行桌面壳构建命令不会安装第三方 CLI、提供商凭据或 Pi 扩展。完整包已配好独立的 Pi 1.7.0 和配套的 pi-subagents 运行时。要单独验证本地适配逻辑，请在 source/pideck-ayu 目录用 Node 22.23.3 运行以下命令。

    node --test packages/piagent-subagents/boss.test.mjs packages/piagent-subagents/bossProviders.test.mjs packages/piagent-subagents/bossMoaHandoff.test.mjs

在同一目录安装上述源码依赖后，可运行下列命令检查消息顺序、历史修复、工作台草稿和交接元数据。

    node --test tests/*.test.mjs

## 适配器与测试

根目录的 `packages` 仅包含本项目维护的适配层和许可说明。语音插件使用独立的 Node 进程，模型和原生库需单独准备。资源搜索读取宿主通过 `PI_CODING_AGENT_DIR` 明确传入的绝对路径，不会自行安装 Pi。搜索词会发送给选择的公共目录。Windows 授权桥须配合独立的 Windows-MCP 服务和宿主权限设置使用。快照扩展位于 `source/pideck-ayu/resources/optional-extensions/piagent-app-snapshot`。

从仓库根目录运行下列测试。将环境变量指向现有引擎和依赖包中包含各自 package.json 的目录。已核验 Pi 1.0.3 和 1.7.0，MoA 兼容测试使用 pi-subagents 0.72.1。适配器测试拦截搜索请求，MoA 兼容测试使用本机回环服务。两者均不需要模型密钥。

```powershell
$env:PIAGENT_TEST_ENGINE_ROOT = '<Pi 安装目录>\node_modules\@earendil-works\pi-coding-agent'
$env:PIAGENT_TEST_SUBAGENTS_ROOT = '<扩展依赖目录>\node_modules\pi-subagents'
node --test scripts/test-tianqi-adapters.mjs
Set-Location source/pideck-ayu
node --test --test-concurrency=2 tests/*.test.mjs packages/piagent-subagents/*.test.mjs
```

安装目录内的 `scripts/update-desktop.ps1` 只查询派天启正式版。Windows 签名脚本 `scripts/sign-tianqi-release.ps1` 使用 PowerShell 7.2 或更新版本。正式签名需可信代码签名证书和时间戳服务。测试签名仅供本机演练，请勿作为正式安装包分发。
