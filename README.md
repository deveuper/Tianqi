# 派天启 · Pai Tianqi

派天启是基于官方 Pi 的桌面工作台。仓库包含桌面壳、Boss 与 MoA、资源搜索、本地语音和 Windows 操作授权的适配源码。快照扩展位于桌面资源目录。欢迎查看、修改和派生。

**1.0.39**　输入框新增魔杖按钮。点一下插入提示，再点一下撤销。右键魔杖或打开「快捷消息 → 破甲助手」，可以预览提示，选择适配模型和场景。提示只写入草稿，确认后再发送。 新增 Magpie 本机网关预设，改进手机网页和会话缓存。[完整更新说明](https://deveuper.github.io/release-notes/pai-tianqi-1.0.39.html)

[下载 Windows x64 安装版](https://github.com/deveuper/Tianqi/releases/download/v1.0.39/Pai-Tianqi-1.0.39-win-x64-Setup.exe) · [SHA-256](https://github.com/deveuper/Tianqi/releases/download/v1.0.39/Pai-Tianqi-1.0.39-win-x64-Setup.exe.sha256)　安装到新的空目录。保留旧目录和其中的 `data`，账号与会话不会自动迁移。

- 通过侧栏管理项目和历史会话，右侧打开文件、差异与预览。
- 按需配置 Pi 扩展、Skill 与 MCP。
- 支持浅色与深色，内置中英文界面。

[Windows 安装版](https://github.com/deveuper/Tianqi/releases/latest) · [产品网站](https://deveuper.github.io/Pi-DeveAgent/) · [构建桌面壳](BUILDING.md) · [设计规范](source/pideck-ayu/DESIGN.md)

## 从主会话交接任务

在 Windows 完整安装版的输入框下方打开多人菜单，选择 **Boss · 跨软件协作**。先开启当前会话，发送 `/boss status` 查看本机工具。接收方 CLI 需单独安装并配置账号。也可以依次发送下面的命令。

    /boss on
    /boss run codex/design 给导出功能列三个验收条件
    /boss run claude/review --from codex/design 检查遗漏的边界情况
    /moa --from-boss claude/review 结合本地项目复核

可续接的小组使用各自的原生线程。跨工具交接只附上选定的结论，其他小组的整段历史保留在原处。小组用量区分本次调用和外部会话累计。各工具的缓存读写统计不可直接换算为费用。

[扩展源码与权限说明](source/pideck-ayu/packages/piagent-subagents/README.md) · [本版更新和安装说明](https://github.com/deveuper/Tianqi/releases/tag/v1.0.39)

## 许可

派天启公开桌面源自 MIT 许可的 [PiDeck](https://github.com/ayuayue/PiDeck)。原有版权与许可保留在 [LICENSE](LICENSE)。[官方 Pi](https://github.com/earendil-works/pi) 独立安装，引用的许可见 [Pi-LICENSE](Pi-LICENSE)。第三方资源及用户自行安装的插件适用各自许可，详见 [第三方声明](THIRD-PARTY-NOTICES.md) 和资源附带的许可。

协作适配基于 [nicobailon / pi-subagents](https://github.com/nicobailon/pi-subagents)。语音模型遵循[单独的模型条款](packages/piagent-local-voice/THIRD-PARTY-NOTICES.md)。更多[实现来源、使用方式参考和本地待审项](https://deveuper.github.io/Pi-DeveAgent/references.html)见官网。

源码快照对应桌面版本 `1.0.39`。Windows 安装包随 GitHub Release 发布。
