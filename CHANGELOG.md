# 派天启更新记录

## 1.0.33 · 2026 年 12 月 12 日

### 新增

- 在 **设置 → 更新** 直接打开派天启的 GitHub 发行页。本地版本目录存在时，仍可打开版本记录。
- 在安装目录双击 `检查桌面更新.cmd` 即可对比本机版本和 GitHub 正式版。它只查询版本，不会自动下载或改动本机文件。
- 公开本地语音、资源搜索和 Windows 操作授权的适配源码，补充 MoA、权限和资源更新的回归测试。快照扩展仍在桌面资源目录。

### 修复

- 冷启动时可能读不到 Pi 版本，之后一直显示空白。受管安装现在读取经过校验的当前 Pi 版本信息，读取失败后可以再试。命令行可用性、WSL 和自定义路径仍单独判断。
- 部分设置入口仍允许直接覆盖受管内置扩展和技能。现在可以比对上游差异或恢复本地备份，主进程也会阻止远程覆盖。这项限制不影响普通第三方包更新。
- 离线语音偶尔把全零录音识别成文字。现在全零录音返回空白，其他录音继续交给识别器。
- 资源搜索扩展仅从宿主明确指定的配置目录读取可选代理设置，移除开发机路径回退。

### 安装与已知限制

Windows x64 安装程序和便携 ZIP 均未签名。请从 [GitHub 发行页](https://github.com/deveuper/Tianqi/releases/tag/v1.0.33) 下载文件和对应的 `.sha256`，核对 SHA-256 后再安装。校验文件用于检查下载内容，不能确认发布者身份。

请安装或解压到新的空目录，保留旧目录和 `data`。新目录使用独立配置，不会自动导入账号、密钥和历史会话。双击根目录的 `Pi DeveAgent.exe` 启动。

测试时有一次在更新页面退出超过 15 秒，复测约 13 秒后正常退出。原因仍待定位。切换版本前，请等待原进程结束。

Boss 和 MoA 延续自上一版。外部 CLI 需要单独安装和登录。任务交出后突然断电能否可靠去重、多工具长期缓存与账单是否一致，仍需进一步验证。不要仅凭面板计数估算费用。

### 代码来源和待审核方案

[官方 Pi](https://github.com/earendil-works/pi) 提供独立运行时，本版随包版本为 1.7.0。桌面源码基于 [ayuayue / PiDeck](https://github.com/ayuayue/PiDeck)，子任务调度使用 [nicobailon / pi-subagents](https://github.com/nicobailon/pi-subagents)。语音识别使用 [SenseVoice](https://github.com/FunAudioLLM/SenseVoice) 的 [ONNX 版本](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17)，详见[语音许可声明](packages/piagent-local-voice/THIRD-PARTY-NOTICES.md)。

[Orca](https://github.com/stablyai/orca) 与 [T3 Code](https://github.com/pingdotgg/t3code) 用于对照多工具交接和线程恢复。可查看官网的[参考项目和具体用途](https://deveuper.github.io/Pi-DeveAgent/references.html)与[派天启待审核事项](https://deveuper.github.io/Pi-DeveAgent/references.html#review)。待审核表示本项目仍在评估，未列为已交付功能。

## 1.0.32

[上一版变更及下载](https://github.com/deveuper/Tianqi/releases/tag/v1.0.32)涵盖 Boss 跨软件交接、编辑草稿保留、长消息排序及旧会话恢复。
