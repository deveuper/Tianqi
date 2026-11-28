# piagent-app-snapshot

独立、可关闭的本地 Pi 扩展。`/app-snapshot` 获取 Windows-MCP 的控件树、窗口信息和截图，写入当前会话；不会自行调用模型。下一条消息才把快照交给当前模型。

快照在后台运行，聊天不会等待捕获完成。`/app-snapshot cancel` 取消授权等待或正在捕获的快照，并关闭本次 MCP 进程；60 秒总超时覆盖本地授权、加载及捕获。关闭或切换 Pi 会话也会取消任务。取消、失败和超时都不添加快照内容。

可限制应用区域：`/app-snapshot [100,100,900,700]`。默认 Snapshot 为桌面状态，授权弹窗会提示读取范围和发送边界。树信息来自 Windows UI Automation，不能保证软件未暴露的控件或屏幕外内容可读；这不是项目文件目录树。

依赖已有 `pi-mcp-adapter` MCP client、`windows-computer-use` 服务配置，以及 `piagent-windows-computer-use-consent` 确认扩展。未安装确认扩展、拒绝、关闭服务或会话过期时不拍照。

通过扩展管理开关关闭；关闭不卸载，重启 Agent 后不再注册命令。Windows-MCP 可独立更新，不需要重新编译桌面壳；本快照扩展也在 Pi packages 目录中独立运行。
