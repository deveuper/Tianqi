# 派天启更新记录

## 1.0.35 · 2026 年 12 月 13 日

### 修复

- **工具调用次数**　连续调用会收进同一组。折叠执行过程时，现在按每组里的调用条数汇总，和展开后的记录一致。
- **版本来源**　Windows 受管版在执行或保存前会拒绝不支持的外部 Pi 路径。旧路径可在「开发设置」清除。启用并配置 WSL 后，新路径须匹配所选发行版和用户。切换环境后，先前环境的结果不会再覆盖新环境的版本信息。

### 复核与限制

参考 [PiDeck #700](https://github.com/ayuayue/PiDeck/issues/700) 的会话规模，用 460 条合成消息和两轮用户输入复查长会话。上一版未复现自动滚回底部，但折叠摘要把 240 次工具调用显示成了 27 个工具。原始记录完整。该样本不能覆盖所有真实会话。WSL 涉及的多环境切换使用模拟检测结果验证。

Windows 程序未签名，随包 Pi 仍为 1.7.0。请核对 SHA-256 后安装到新目录。使用旧版会话前保留原有目录和数据。其他更新内容与已知限制见下方 1.0.34 记录。

## 1.0.34 · 2026 年 12 月 13 日

### 新增

- 在 **设置 → 更新** 点击「检测环境」即可检查 Pi 命令行。受管安装缺少检测缓存时，界面会分别说明内核版本和命令行检测状态。
- 手动运行定时任务会显示排队或跳过等结果。提交期间会防止重复点击，保存或删除失败后可直接重试。是否执行成功请看任务记录。

### 修复

- 用量面板保持打开时按设定间隔持续刷新，关闭自动刷新后，旧请求返回不会重新启用轮询。间隔为 0 时停止轮询。
- 导入模型列表时识别更多输入和输出上限字段，跳过无效值。Gemini 的输入、输出上限分开保留。
- 受管内置扩展和技能的只读比对使用独立网络会话。关闭程序会取消未完成的比对，减少慢解析造成的退出等待。

### 参考与限制

对照 PiDeck 开发分支的[用量刷新](https://github.com/ayuayue/PiDeck/commit/8f17e7889c9cce98df27147b668ec92c62674b8e)、[模型字段](https://github.com/ayuayue/PiDeck/commit/2802899c0f26bcc2514d62cdf83bedc992d7c50b)和[定时任务](https://github.com/ayuayue/PiDeck/commit/ad5b8f254b505c0809020f15a5e1c3c3a38b5484)进行适配。更多[上游来源与待审方案](https://deveuper.github.io/Pi-DeveAgent/references.html#review)见官网。

随包官方 Pi 保持 1.7.0。自定义路径和 WSL 需单独检测。外部 CLI 接受任务后突然断电时的重复执行风险、长期缓存命中与实际费用仍待验证。Windows 安装程序和便携版均未签名，请核对同名 SHA-256 文件，安装到新空目录并保留旧目录及数据。新版不会自动导入个人配置与会话。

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
