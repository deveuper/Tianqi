# 构建天启桌面壳

源码快照版本为 `1.0.32`。目录 `source/pideck-ayu` 保留现有构建入口。使用 Node.js 22.23.3 和 npm 11.6.2，从副本根目录运行以下 PowerShell 命令。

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
