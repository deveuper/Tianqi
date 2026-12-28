# PiAgent Windows binding

Upstream: https://github.com/nicobailon/pi-subagents, npm 0.72.1.
The wrapper follows the verified official Pi runtime selected by the desktop/CLI launcher through `PIAGENT_ACTIVE_ENGINE_ROOT`, using Node 22.23.3. The 1.0.40 desktop build ships official Pi 1.12.0. Child agents switch to a newly verified slot after their parent session restarts.

This folder contains the Boss and MoA extension for the desktop distribution. It uses the separate upstream pi-subagents runtime. Desktop-only builds do not install a Pi runtime or register this extension.

The packaged pi-subagents 0.72.1 uses a validated Node binary for CLI and background launches. The packaging step also applies `patchBackgroundPeers.mjs` to the copy of `src/runs/background/runner-aliases.js` in the distribution. It checks the host's declared dependencies for chord, following [pi-subagents](https://github.com/nicobailon/pi-subagents) 0.90.0. Modern Pi versions omit this package. A missing declared dependency still fails. Original files and license are retained in `upstream-originals`. Recheck these three compatibility changes when updating the upstream package.

No global environment variables, external CLI authentication, Computer Use permissions, or model credentials are installed. Native children inherit the user's selected Pi model. Paid model execution and complete Windows background lifecycle need verification after the user configures their own provider.

## Boss 跨软件协作

在 Pi 会话输入 `/boss on`，然后用 `/boss status` 查看本机可用的 CLI。在含 Boss 入口的桌面版中，也可从输入框下方的多人图标打开“Boss · 跨软件协作”。选择接收方和来源后点“放入输入框”，补充任务并发送。

输入框上方的状态条显示本次交给哪个小组、材料来自哪里，以及是否已完成。Codex、支持结构化输出的 Claude Code 和 DeepSeek Harness 会在各自报告消息或工具调用时更新状态。Z Code 提供运行与最终结果。点击“取消交接”可停下这一单，随后仍可在同一会话继续工作。

在“交接”里可以选择已有小组作为接收方，也可以直接从列表选取完整结论作为材料。标有“节选”的结果需先由来源小组整理成较短的结论。软件账号和原生线程 ID 由各自 CLI 管理。

```text
/boss run codex/design 为示例导出功能列出三个验收条件
/boss run claude/review --from codex/design 检查这些条件有没有遗漏
/boss run codex/design --from claude/review 修订验收条件
/moa --from-boss codex/design 从实现和测试两个角度再审一次
/boss run claude/review --from moa 核对小组最终决定
```

交接面板的「小组用量」按工具列出输入、输出、缓存读写。Codex 的原生会话累计值与其他工具的最近一次数据分开展示。横线表示未上报，0 表示实际返回零。文件大小指本地交接记录，不代表服务端缓存或费用。

普通文字继续交给当前 Pi 模型。开启后，主模型也可通过 `boss_handoff` 工具委派任务。每个“软件/组名”在当前分支有自己的原生线程，MoA 沿用已配置的参与模型与角色。只向接收方传递本轮任务和显式指定的最新结论。超长结果在界面标明节选，需要原小组先给出较短的完整结论才能继续交接。

Codex 和 Claude Code 默认使用受限配置。若模型由 CC Switch 等工具写入本机配置，可在允许使用原生配置的 Pi 会话中输入 `/boss allow codex` 或 `/boss allow claude`。DeepSeek Harness 和 Z Code 首次接入分别使用 `/boss allow dsh`、`/boss allow zcode`。原生配置可加载该软件自己的插件，切换授权会重新建立外部线程。用 `/boss revoke 软件代号` 撤销，或用 `/boss off` 关闭当前分支的 Boss。

`/boss show claude/review` 可查看最近结果和软件报告的用量。Codex 续接时报告线程累计值，缺失的字段显示为未知。原生会话历史和供应商的提示词缓存由各软件管理。`/boss cancel` 请求取消当前交接。已发送给供应商的请求可能计入用量。

`/boss status` 同时显示本会话交接文件实际占用的字节数。每个 Pi 会话的交接文件上限为 1 MiB，每个参与小组只保存最近一次成功结论。

## PiAgent MoA command

The local wrapper also registers `/moa` through pi-subagents' public in-process RPC and runtime-agent events; it does not start a second SDK/client session. Desktop settings accept any number of named proposal roles (minimum two), their models, a cross-review role, and a final decision-maker from Pi's currently available models that have configured authentication. Each workflow sets its fan-out budget to the number of proposal roles plus review and decision, overriding pi-subagents' default per-run limit of 64. The installed Pi profile sets `maxSubagentSpawnsPerSession` to `0` (unlimited) so the session budget does not silently reject larger workflows. At least two proposal roles must use different models. Preferences store role names and `provider/model` IDs under `<PI_CODING_AGENT_DIR>/extensions/piagent-subagents/moa-preferences.json`; API keys are never copied there. Existing four-field preferences are migrated in memory and rewritten in the new shape after configuration. `/moa models` lists the same authenticated-and-available set. If none are available, task launches stop before RPC spawn and do not call a model.

`/moa <task>` fans out configured proposals, cross-reviews, and decides. `--rounds N` accepts any positive safe integer; `-1` or disabling the forced round limit continues until the decision role returns valid `ready`, `reason`, and `decision` JSON. Time and token budgets remain separately configurable, with `0` disabling each limit. Invalid decisions stop the workflow with an error. `--implement` requires an explicitly configured separate executor with `write`, `edit`, and Pi's `bash`; the decision maker stays read-only. An empty executor model is allowed in read-only discussions. A preceding round's implementation overlaps the next discussion; review and a final decision check the actual implementation evidence. Proposals, review and decision have a read/grep/find/ls-only allowlist; no role receives MCP or network tools. `/moa status` and `/moa stop` target only this session's tracked run. Unconfirmed startup is never automatically retried.

Desktop settings include seven editable domain templates with empty model selections. Global defaults, project overrides, conversation overrides, and a one-run override are independent. Conversation commands carry the effective configuration through the existing Pi command channel because desktop and Pi session IDs differ. Saving a conversation configuration as a global template does not change another project's override or select personal models automatically.

Before any implementation evidence exists, cross-review uses a derived synthesis agent with the configured reviewer's model, thinking and professional direction, but an empty tool allowlist. It receives complete proposal text and cannot browse its own workflow artifacts. After implementation, the original reviewer still has read/grep/find/ls for independent project-file verification. This adds no model call or configuration field; the run snapshot labels the derived role as proposal review and preserves its native child identity across history restoration.

The extension publishes `piagent-moa-state` through the existing Pi RPC widget channel, retaining session/runtime identity, roles/models, round/phase events and output summaries. Real child launch boundaries trigger one targeted upstream RPC transcript read of the preceding child's existing JSONL; cancellation boundaries can also trigger a read. Discussion and decision output therefore appears while later stages are still running. This is a recent-record preview, not a synthetic token stream or polling runner. Snapshots persist as branch-scoped custom entries. Session restoration marks previous runs historical; unfinished runs become interrupted and are never automatically relaunched. Completed children publish standard `subagents:record` entries with real child session paths so the desktop can open complete conversation and tool traces. Snapshot completion describes orchestration, not independent project acceptance.

Reference behavior: [Hermes MoA](https://github.com/NousResearch/hermes-agent/blob/main/agent/moa_loop.py), [group-chat log/member state](https://github.com/NousResearch/hermes-agent/blob/main/apps/desktop/src/plugins/hermes-bots/group-chat.ts), [child lifecycle contract](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/developer-guide/subagent-lifecycle-api.md). These informed role separation, retained discussion history and explicit interrupted state; Hermes runtime/UI is not imported.

Each workflow admits the configured number of child launches, subject to two concurrent children, a 15-minute timeout, provider capacity, and a default reported-usage budget of 60,000 uncached input and output tokens. Cached tokens are excluded by the upstream runner. The budget is checked as later children are admitted; it is not a fixed-price limit and does not instantly interrupt already-running children. More roles increase model calls and possible cost. Full proposal, review, decision and implementation text is relayed without a shell-imposed character cutoff; official Pi manages context compaction. Workflow/child success is not by itself acceptance that the user's task is correct or complete; implementation verification must be reported separately.

`moa.test.mjs` covers model/auth filtering, legacy preference migration, custom role count/names, role tool boundaries, command parsing, RPC timeout/correlation, and workflow bounds. `moa.rpc.integration.test.mjs` runs the official Pi CLI over its real RPC protocol with a temporary profile and loopback-only synthetic OpenAI-compatible models; this verifies three-role dispatch and five-child wiring, not model quality or paid-provider behavior.

`--strict-json` is optional and defaults off. It validates the entire final model text with JSON.parse; extra prose, code fences and partial JSON fail the workflow. The original model output remains in its native child session. Internal implementation decisions also require valid ready/reason/decision fields; final acceptance after an implementation uses its actual post-write audit, rather than the preceding plan's ready flag.

With the desktop security gate active on Windows, `moaApprovalBridge.mjs` delegates a headless child's standard/strict ask action to the current parent's existing confirmation UI. The named pipe, random token and environment slots exist only for that MoA run. Approval requires the registered child, owned native session and exact persisted tool call/arguments; stop, session switch, disconnect and late approval cannot grant execution. Read-only roles still cannot write or run shell tools. Nested codemode approvals currently remain denied because their outer session does not contain independently provable nested tool-call entries. This bridge grants one confirmed action, not full access, and does not change user security settings.

`moaRecovery.mjs` restores missing failure-event summaries from the official owned run/status and native child JSONL, preserving complete final text. It rejects redirected/outside paths, invalid identities, status over 4 MiB, sessions over 64 MiB, lines over 16 MiB and more than 4,096 steps. Oversized source artifacts remain intact; the dashboard reports that recovery failed rather than silently cutting the original text. Both helper files must ship beside index.ts and moa.mjs.

The 2026-10-07 domestic coding acceptance with MiMo flash and DeepSeek flash did not complete: its 15,000 uncached-token admission budget blocked further children after two proposals and review had already reported 31,136 input plus output tokens. Existing in-flight requests can exceed that budget. Of the three independent assertions, one passed and two failed; the original function was not modified and acceptance failed. This failure is separate from the official loopback checks that proved real parent approval, denial and strict-output rejection; it is not evidence that paid-provider coding quality passed.

The subsequent v14 bounded clamp acceptance preserves both attempts: a 25,000-token admission failed after implementation (3/3 independent checks passed), while the explicitly authorized 35,000 admission completed implementation, post-write audit and strict acceptance with 3/3 checks. Reported uncached input plus output was respectively 25,457 and 30,862; cache reads are recorded separately. This is one small coding task, not evidence of AAA game quality or a fixed 40% token reduction. The larger game benchmark remained incomplete: its final bounded attempt wrote three files, lacked main.mjs and passed 8/12 independent rules. Any later team-completed demo is separate from real Pi/MoA work.

`moaProviderCompat.mjs` uses official Pi 1.0.3 `before_provider_request` (verified against actual localhost HTTP requests). For [official MiMo Chat HTTPS /v1 endpoints](https://github.com/XiaomiMiMo/awesome-mimo-agent/blob/main/docs/pi_mono.md) (pay-as-you-go and CN/SGP/AMS Token Plan), a reasoning model at off receives the missing thinking.disabled field. Explicit thinking payloads/formats, off:null mapping, other models/providers and proxies remain unchanged. It is active in ordinary parent conversations and every MoA child without altering stored model/auth settings or Pi runtime files.

`moaResultIntegrity.mjs` loads only in MoA children. Official Pi's message_end replacement marks terminal length exhaustion or an entire pseudo-tool XML response as a business error before later stages run. Native content, usage and rawStopReason remain intact; moaOriginalStopReason records the provider's prior stop reason while the canonical child stopReason becomes error. The historical user sessions are not rewritten. Actual official RPC fixtures prove subsequent reviewer/decision/writer calls are absent and complete child evidence is retained; arbitrary failed tool counts alone do not fail a role. Both new runtime helpers must ship beside index.ts.
