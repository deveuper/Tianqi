import path from "node:path";
import { MOA_LIMITS, moaCompletionStatus, validateMoaRoleResult } from "./moa.mjs";
import { readOwnedMoaSession, readOwnedMoaStatus } from "./moaRecovery.mjs";

/** Attach an explicitly selected reply after command parsing so its text cannot change run options. */
export async function prepareBossMoaTask(task, ctx, readHandoff) {
	if (!/^--from-boss(?:\s|$)/.test(task)) return { title: task, workflow: task };
	const selection = /^--from-boss\s+(\S+)\s+([\s\S]+)$/.exec(task);
	if (!selection?.[2].trim()) throw new Error("请指定 Boss 参与者，并说明要交给 MoA 的任务。");
	const [, participant, objective] = selection;
	const source = await readHandoff(ctx, participant);
	if (source.participant !== participant || !source.text?.trim()) throw new Error("这位参与者没有可以交接的结论。");
	const workflow = `${objective}\n\n参考材料 · ${participant}\n${source.text}`;
	if (workflow.length > MOA_LIMITS.maxTaskChars) throw new Error("任务和交接结果超过 MoA 输入上限，请先让来源小组提供较短的结论。");
	// The progress widget persists snapshots repeatedly. Keep the evidence in the
	// actual workflow input and store only the user's goal and source in its title.
	return { title: `${objective} · ${participant}`, workflow };
}

/** Only the last finished workflow on this branch may hand off its actual decision turn. */
export async function readCompletedMoaHandoff(ctx, tempRoot = process.env.PI_SUBAGENTS_TEMP_ROOT) {
	const manager = ctx.sessionManager;
	const latest = () => manager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "piagent-moa-state-v1")?.data;
	const snapshot = latest();
	const parentSessionFile = manager.getSessionFile();
	const parentSessionId = manager.getSessionId();
	if (!tempRoot || !parentSessionFile || snapshot?.v !== 1 || snapshot.piSessionId !== parentSessionId || snapshot.sessionFile !== parentSessionFile || snapshot.status !== "completed" || snapshot.phase !== "finished" || typeof snapshot.runId !== "string") throw new Error("当前会话分支尚无可交接的完整 MoA 决策。");
	const { runId } = snapshot;
	const status = await readOwnedMoaStatus({ directory: path.join(tempRoot, "async-subagent-runs", runId), tempRoot, runId, parentSessionId, parentSessionFile });
	const decision = snapshot.roles?.find((item) => item.kind === "decision")?.agent;
	const last = status.steps.at(-1);
	// At the final round limit the reviewer's implementation audit becomes the
	// workflow's returned decision. Sending the earlier plan would reverse it.
	const finalAudit = snapshot.implement && last?.workflowKey === "final-audit" && snapshot.roles?.some((role) => role.kind === "reviewer" && role.agent === last.agent);
	const step = finalAudit ? last : decision && status.steps.findLast((item) => item?.agent === decision);
	if (status.state !== "complete" || moaCompletionStatus({ state: status.state, results: status.steps }) !== "completed" || step?.status !== "completed" || typeof step.sessionFile !== "string") throw new Error("MoA 决策缺少成功的原生运行记录。");
	const native = await readOwnedMoaSession({ sessionFile: step.sessionFile, parentSessionFile, runId: step.runId ?? runId });
	if (native.assistant?.stopReason !== "stop" || !native.output.trim() || validateMoaRoleResult({ output: native.output }).success === false) throw new Error("MoA 决策输出不完整，无法交接。");
	if (manager.getSessionId() !== parentSessionId || manager.getSessionFile() !== parentSessionFile || latest()?.runId !== runId) throw new Error("当前会话或 MoA 工作流已切换，请重新选择结论。");
	return { participant: "moa", text: native.output };
}
