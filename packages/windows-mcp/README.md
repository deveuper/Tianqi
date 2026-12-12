# Windows 操作授权

本目录中的 `computer-use-consent.ts` 和 `computer-use-policy.ts` 将工具调用与派天启的任务和会话权限关联。Windows 发行版使用 [CursorTouch / Windows-MCP 0.8.6](https://github.com/CursorTouch/Windows-MCP/tree/v0.8.6)，运行时随完整安装包提供。源码仓库只包含本地授权适配器和上游许可。

在设置中检查电脑控制插件和当前会话的授权范围。默认需要本地确认。截图、界面文本以及工具返回值可能进入当前对话并传给所选模型服务商，请先关闭敏感窗口。

扩展加载成功仅代表授权接口已注册。实际操作还取决于 MCP 服务、本机桌面环境、工具是否启用和当前任务权限。停用后若已有任务正在运行，请在会话中检查该任务状态。
