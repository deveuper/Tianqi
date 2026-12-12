# 派天启 · Pai Tianqi

派天启是基于官方 Pi 的桌面工作台。仓库包含桌面壳、Boss 与 MoA、资源搜索、本地语音和 Windows 操作授权的适配源码。快照扩展位于桌面资源目录。欢迎查看、修改和派生。

**1.0.35** 修正折叠摘要里的工具调用次数，修复受管版误保存外部 Pi 路径和切换环境后沿用旧版本提示的问题。保留更新页环境检测和用量面板持续刷新的改进。[查看本版改动、已知限制与待验证项](CHANGELOG.md)

Windows x64 安装程序和便携包均未进行代码签名。请核对同名 SHA-256 文件，安装或解压到新空目录。保留原目录和其中的 `data`，新目录不会自动导入账号与会话。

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

[扩展源码与权限说明](source/pideck-ayu/packages/piagent-subagents/README.md) · [本版更新和安装说明](https://github.com/deveuper/Tianqi/releases/tag/v1.0.35)

## 许可

派天启公开桌面源自 MIT 许可的 [PiDeck](https://github.com/ayuayue/PiDeck)。原有版权与许可保留在 [LICENSE](LICENSE)。[官方 Pi](https://github.com/earendil-works/pi) 独立安装，引用的许可见 [Pi-LICENSE](Pi-LICENSE)。第三方资源及用户自行安装的插件适用各自许可，详见 [第三方声明](THIRD-PARTY-NOTICES.md) 和资源附带的许可。

协作适配基于 [nicobailon / pi-subagents](https://github.com/nicobailon/pi-subagents)。语音模型遵循[单独的模型条款](packages/piagent-local-voice/THIRD-PARTY-NOTICES.md)。更多[实现来源、使用方式参考和本地待审项](https://deveuper.github.io/Pi-DeveAgent/references.html)见官网。

源码快照对应桌面版本 `1.0.35`。Windows 安装包随 GitHub Release 发布。
