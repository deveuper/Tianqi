import { classifyModelFallbackError } from "../../shared/sessionModelFallback";
import type { SessionModelFallback } from "../../shared/sessionModelFallback";
import type { SessionModelPreference, SessionRuntimeTarget } from "../../shared/types/session";

type Cycle = { target: SessionRuntimeTarget; attempted: Set<string>; pendingTools: Set<string>; reason?: string; recovering: boolean; settledWhileRecovering?: boolean };
const key = (model: SessionModelPreference) => JSON.stringify([model.provider, model.modelId]);

/** Tracks only routing policy; Pi keeps ownership of model calls, history and retries. */
export class SessionModelFallbackRouter {
	private readonly cycles = new Map<string, Cycle>();
	constructor(
		private readonly config: (sessionId: string) => SessionModelFallback | undefined,
		private readonly recover: (target: SessionRuntimeTarget, model: SessionModelPreference, reason: string, current: () => boolean) => Promise<"continued" | "unavailable" | "stopped">,
		private readonly pause?: (target: SessionRuntimeTarget, reason: string) => void,
	) {}

	begin(target: SessionRuntimeTarget, current?: SessionModelPreference): void {
		this.cancel(target.sessionId);
		if (!this.config(target.sessionId)?.enabled) return;
		this.cycles.set(target.sessionId, { target, attempted: new Set(current ? [key(current)] : []), pendingTools: new Set(), recovering: false });
	}

	cancel(sessionId: string): void {
		this.cycles.delete(sessionId);
	}

	observe(target: SessionRuntimeTarget, event: unknown): void {
		const cycle = this.cycles.get(target.sessionId);
		if (!cycle || cycle.target.agentId !== target.agentId || cycle.target.runtimeGeneration !== target.runtimeGeneration || !event || typeof event !== "object" || !("type" in event)) return;
		if (event.type === "agent_start") cycle.reason = undefined;
		if (event.type === "message_end" && "message" in event && event.message && typeof event.message === "object") {
			const message = event.message;
			if ("role" in message && message.role === "assistant" && "content" in message && Array.isArray(message.content)) {
				for (const part of message.content) if (part?.type === "toolCall" && typeof part.id === "string") cycle.pendingTools.add(part.id);
			}
			if ("role" in message && message.role === "toolResult" && "toolCallId" in message && typeof message.toolCallId === "string") cycle.pendingTools.delete(message.toolCallId);
		}
		if (event.type === "tool_execution_end" && "toolCallId" in event && typeof event.toolCallId === "string") cycle.pendingTools.delete(event.toolCallId);
		if (event.type === "agent_end" && !("willRetry" in event && event.willRetry === true)) {
			const messages = "messages" in event && Array.isArray(event.messages) ? event.messages : [];
			const lastError = messages.filter((message) => message?.role === "assistant" && message.stopReason === "error").pop();
			const lastAssistant = messages.filter((message) => message?.role === "assistant").pop();
			const contentError = Array.isArray(lastAssistant?.content) ? lastAssistant.content.find((part: { type?: string }) => part?.type === "error") : undefined;
			const error = ("errorMessage" in event ? event.errorMessage : undefined) ?? ("error" in event ? event.error : undefined) ?? lastError?.errorMessage ?? contentError?.text ?? contentError?.message;
			if ("stopReason" in event && event.stopReason === "aborted") this.cancel(target.sessionId);
			else cycle.reason = classifyModelFallbackError(error ?? event);
		}
		if (event.type === "auto_retry_end" && "success" in event && event.success === false) {
			const error = "finalError" in event ? event.finalError : "errorMessage" in event ? event.errorMessage : undefined;
			cycle.reason = classifyModelFallbackError(error ?? event);
		}
		if (event.type !== "agent_settled") return;
		if (cycle.recovering) {
			cycle.settledWhileRecovering = true;
			return;
		}
		if (!cycle.reason) {
			this.cancel(target.sessionId);
			return;
		}
		if (cycle.pendingTools.size) {
			this.pause?.(target, "工具调用的完成状态尚未确认，请检查后手动继续");
			this.cancel(target.sessionId);
			return;
		}
		cycle.recovering = true;
		// Local Pi listeners run before AgentManager applies the event; resume after its state settles.
		queueMicrotask(() => {
			void this.failover(cycle);
		});
	}

	private async failover(cycle: Cycle): Promise<void> {
		const current = () => this.cycles.get(cycle.target.sessionId) === cycle && this.config(cycle.target.sessionId)?.enabled === true;
		let exhausted = true;
		try {
			for (const model of this.config(cycle.target.sessionId)?.models ?? []) {
				if (!current()) return;
				if (cycle.attempted.has(key(model))) continue;
				cycle.attempted.add(key(model));
				const result = await this.recover(cycle.target, model, cycle.reason ?? "模型服务失败", current);
				if (!current()) return;
				if (result === "continued") return;
				if (result === "stopped") {
					exhausted = false;
					break;
				}
			}
			if (current()) {
				if (exhausted) this.pause?.(cycle.target, "本轮备用模型已全部尝试或不可用，请检查配置后手动继续");
				this.cancel(cycle.target.sessionId);
			}
		} finally {
			cycle.recovering = false;
			if (current() && cycle.settledWhileRecovering) {
				cycle.settledWhileRecovering = false;
				this.observe(cycle.target, { type: "agent_settled" });
			}
		}
	}
}
