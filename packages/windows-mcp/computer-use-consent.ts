import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { createHash } from 'node:crypto';
import { getComputerUseProcessBinding, isComputerUseAutoApproved, isSameComputerUseSession, readComputerUseSessionIdentity } from './computer-use-policy';

const eventName = 'pi-mcp-adapter:tool-approval-request';
const serverName = 'windows-computer-use';
const requestMarker = '__PI_DECK_COMPUTER_USE__';
const communityTools = new Set(['find_roots', 'observe_ui', 'search_ui', 'expand_ui', 'inspect_ui', 'act_ui', 'read_text', 'wait_for', 'launch_browser', 'navigate_browser', 'evaluate_browser']);
const observationTools = new Set(['find_roots', 'observe_ui', 'search_ui', 'expand_ui', 'inspect_ui', 'read_text', 'wait_for', 'Snapshot']);
const scopeChoices = {
  once: '仅允许此次观察',
  task: '允许本轮只读观察（窗口、截图和 UI 查询）',
  session: '允许本会话只读观察（可用 /computer-permission revoke 撤销）',
  deny: '拒绝此次观察',
};
type ApprovalRequest = {
  serverName: string;
  originalToolName: string;
  args: Record<string, unknown>;
  origin?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  claim(handler: () => Promise<'allow_once' | 'deny'>): boolean;
};
function isApprovalRequest(value: unknown): value is ApprovalRequest {
  if (!value || typeof value !== 'object') return false;
  return 'serverName' in value && value.serverName === serverName &&
    'originalToolName' in value && typeof value.originalToolName === 'string' &&
    'args' in value && !!value.args && typeof value.args === 'object' &&
    'claim' in value && typeof value.claim === 'function';
}

/** Scoped local consent, with explicit desktop opt-in for full-access sessions only. */
export default function computerUseConsent(pi: ExtensionAPI) {
  const snapshotPath = process.env.PIDECK_SECURITY_CONFIG ?? '';
  const sessionId = process.env.PIDECK_SESSION_ID ?? '';
  const binding = getComputerUseProcessBinding(snapshotPath, sessionId);
  let context: ExtensionContext | undefined;
  let enabledForTask = false;
  let authorizationGeneration = 0;
  let observationScope: 'none' | 'task' | 'session' = 'none';
  let observedIdentity: ReturnType<typeof readComputerUseSessionIdentity> = null;
  // Both tool_call gates may run in either order. One invocation gets one local
  // consent, with cancellation and policy revalidation still owned by the gate.
  const invocationChecks = new Map<string, { fingerprint: string; generation: number; identity: ReturnType<typeof readComputerUseSessionIdentity>; check: Promise<boolean> }>();
  const reset = () => { enabledForTask = false; observationScope = 'none'; authorizationGeneration += 1; invocationChecks.clear(); };
  const isAutoBound = (ctx: ExtensionContext) => {
    const identity = readComputerUseSessionIdentity(ctx);
    // Some consumers mutate one manager/context instead of replacing the context.
    // Manual observation grants belong to the actual Pi session as well.
    if (!isSameComputerUseSession(observedIdentity, identity)) observationScope = 'none';
    observedIdentity = identity;
    if (!identity || !isSameComputerUseSession(binding.identity, identity)) binding.invalidated = true;
    return binding.initialized && !binding.invalidated && !binding.revoked;
  };
  pi.on('session_start', async (event, ctx) => {
    context = ctx;
    reset();
    observedIdentity = readComputerUseSessionIdentity(ctx);
    if (!binding.initialized) {
      binding.initialized = true;
      binding.identity = readComputerUseSessionIdentity(ctx);
      // Recreated extensions after fork/resume still inherit the original env key.
      // Only a genuine process startup may establish the initial desktop binding.
      if (event.reason !== 'startup') binding.invalidated = true;
    }
    if (event.reason === 'new' || event.reason === 'resume' || event.reason === 'fork' || event.previousSessionFile !== undefined) binding.invalidated = true;
    isAutoBound(ctx);
  });
  pi.on('session_shutdown', async (event) => {
    if (event.reason === 'new' || event.reason === 'resume' || event.reason === 'fork') binding.invalidated = true;
    context = undefined;
    reset();
  });
  pi.on('before_agent_start', async (event) => {
    enabledForTask = event.prompt.includes(requestMarker);
    if (observationScope === 'task') observationScope = 'none';
    authorizationGeneration += 1;
    if (!enabledForTask || !context) return;
    const active = context;
    const generation = authorizationGeneration;
    const identity = readComputerUseSessionIdentity(active);
    // The model needs the same current grant that the tool gate enforces, otherwise
    // it may keep asking for permission before it ever reaches an approved tool.
    const auto = active.hasUI && isAutoBound(active) && await isComputerUseAutoApproved(snapshotPath, sessionId);
    if (context !== active || generation !== authorizationGeneration || !enabledForTask || !isSameComputerUseSession(identity, readComputerUseSessionIdentity(active))) return;
    const hint = auto && isAutoBound(active)
      ? '本轮 Computer Use 电脑观察、截图、点击、输入、浏览器导航和脚本操作已授权：用户已明确开启完全访问电脑免确认。请直接执行这些已授权操作，不再通过 ask_question、select、confirm 或对话重复索取许可。目标或范围不明确时仍可澄清；取消或拒绝后立即停止，不绕过工具授权检查。'
      : '本轮已启用电脑控制。Computer Use 电脑操作仍受本地电脑授权策略约束，是否执行以工具授权检查结果为准；目标或范围不明确时可澄清，取消或拒绝后停止，不重复提问或绕过授权。';
    return { systemPrompt: `${event.systemPrompt ?? ''}\n\n${hint}` };
  });
  pi.on('agent_end', async () => {
    enabledForTask = false;
    if (observationScope === 'task') observationScope = 'none';
    authorizationGeneration += 1;
    invocationChecks.clear();
  });
  pi.registerCommand('computer-permission', {
    description: 'Show or revoke scoped Computer Use observation permission',
    handler: async (args, ctx) => {
      if (args.trim() === 'revoke') {
        observationScope = 'none';
        binding.revoked = true;
        authorizationGeneration += 1;
        ctx.ui.notify('已撤销本会话电脑免确认和观察授权；下次操作会重新显示本地授权。', 'info');
      } else {
        const label = observationScope === 'session' ? '本会话' : observationScope === 'task' ? '本轮' : '无';
        const auto = isAutoBound(ctx) && await isComputerUseAutoApproved(snapshotPath, sessionId) && isAutoBound(ctx);
        ctx.ui.notify(`电脑只读观察授权：${label}。完全访问免确认：${auto ? '已启用' : '未启用'}。使用 /computer-permission revoke 撤销本会话授权。`, 'info');
      }
    },
  });

  async function approve(tool: string, args: object, options: { signal?: AbortSignal; timeoutMs?: number; explicitSnapshot?: boolean } = {}): Promise<boolean> {
    const active = context;
    const generation = authorizationGeneration;
    if ((!enabledForTask && !options.explicitSnapshot) || !active?.hasUI || options.signal?.aborted) return false;
    const invocationIdentity = readComputerUseSessionIdentity(active);
    const preview = JSON.stringify(args).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    if (preview.length > 12000) return false;
    const readOnly = observationTools.has(tool);
    const stillCurrent = () => context === active && generation === authorizationGeneration &&
      (enabledForTask || options.explicitSnapshot === true) && !options.signal?.aborted &&
      isSameComputerUseSession(invocationIdentity, readComputerUseSessionIdentity(active));
    // Refresh for every invocation so switching level/opt-in does not require a new Pi
    // runtime. Recheck generation after the disk await to reject cancelled/old requests.
    const auto = isAutoBound(active) && await isComputerUseAutoApproved(snapshotPath, sessionId);
    if (!stillCurrent()) return false;
    if (auto && isAutoBound(active)) return true;
    // A one-off Snapshot never creates a whole-task grant.
    if (readOnly && enabledForTask && observationScope !== 'none') return true;
    const details = `操作：${tool}\n\n窗口与截图内容会交给当前模型服务商。请关闭不希望被读取的窗口。\n\n参数：\n${preview}`;
    const requestedTimeout = options.timeoutMs;
    const timeout = typeof requestedTimeout === 'number' && Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? Math.min(60_000, requestedTimeout) : 60_000;
    const expiry = `${Math.ceil(timeout / 1000)} 秒未回答自动拒绝。`;
    try {
      if (readOnly && enabledForTask) {
        const selected = await active.ui.select(`允许电脑只读观察？\n\n${details}\n\n范围只覆盖读取窗口、截图和查询，不包括点击、输入、导航或执行脚本。${expiry}`, Object.values(scopeChoices), { signal: options.signal, timeout });
        if (!stillCurrent()) return false;
        if (selected === scopeChoices.task) observationScope = 'task';
        else if (selected === scopeChoices.session) observationScope = 'session';
        return selected === scopeChoices.once || selected === scopeChoices.task || selected === scopeChoices.session;
      }
      const allowed = await active.ui.confirm('允许本次电脑操作？', `${details}\n\n仅允许这一次操作。已有只读观察授权不会允许点击、输入、支付、删除等修改。${expiry}`, { signal: options.signal, timeout });
      return allowed && stillCurrent();
    } catch { return false; }
  }
  const approveInvocation = (id: string | undefined, tool: string, input: object, signal?: AbortSignal) => {
    if (!id) return approve(tool, input, { signal });
    if (signal?.aborted) return Promise.resolve(false);
    const fingerprint = createHash('sha256').update(JSON.stringify([tool, input])).digest('hex');
    const existing = invocationChecks.get(id);
    if (existing) return existing.fingerprint === fingerprint && existing.generation === authorizationGeneration &&
      isSameComputerUseSession(existing.identity, context ? readComputerUseSessionIdentity(context) : null) ? existing.check : Promise.resolve(false);
    // A blocked tool may never reach the other handler; keep the map bounded.
    if (invocationChecks.size >= 256) return Promise.resolve(false);
    const checked = approve(tool, input, { signal });
    invocationChecks.set(id, { fingerprint, generation: authorizationGeneration, identity: context ? readComputerUseSessionIdentity(context) : null, check: checked });
    return checked;
  };
  pi.on('tool_call', async (event, ctx) => {
    if (!communityTools.has(event.toolName)) return;
    if (!enabledForTask || !context?.hasUI) return { block: true, reason: '请先在输入栏启用电脑控制。本次电脑操作没有本地授权。' };
    if (!await approveInvocation(event.toolCallId, event.toolName, event.input ?? {}, ctx?.signal)) return { block: true, reason: '本次电脑操作未获本地授权，或授权已过期/撤销。请停止此操作，不要重复提问。' };
  });
  pi.on('tool_result', (event) => { invocationChecks.delete(event.toolCallId); });
  pi.events.on('pi-deveagent:computer-consent-delegate', (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const request = value as { toolName?: string; toolCallId?: string; sourcePath?: string; input?: object; signal?: AbortSignal; claim?: (source: string, approve: () => Promise<boolean>) => boolean };
    if (!request.toolName || !communityTools.has(request.toolName) || typeof request.claim !== 'function') return;
    // Resolve from Pi's actual registry, not metadata supplied by a tool input.
    const actual = pi.getAllTools?.().find(tool => tool.name === request.toolName)?.sourceInfo?.path?.replace(/\\/g, '/');
    if (!actual || actual !== request.sourcePath || !/\/node_modules\/@injaneity\/pi-computer-use\/extensions\/computer-use\.ts$/i.test(actual)) return;
    request.claim(actual, () => approveInvocation(request.toolCallId, request.toolName!, request.input ?? {}, request.signal));
  });
  pi.events.on(eventName, (value: unknown) => {
    if (!isApprovalRequest(value)) return;
    value.claim(async () => {
      const explicitSnapshot = value.origin === 'piagent-app-snapshot' && value.originalToolName === 'Snapshot' && value.args.use_ui_tree === true;
      return await approve(value.originalToolName, value.args, { signal: value.signal, timeoutMs: value.timeoutMs, explicitSnapshot }) ? 'allow_once' : 'deny';
    });
  });
}
