/** MoA child quality gate. Provider content/usage stay intact and native evidence retains the original stop reason. */
export function moaTerminalIntegrity(message) {
	if (message?.role !== "assistant") return undefined;
	const output = Array.isArray(message.content) ? message.content.filter((part) => part.type === "text" && typeof part.text === "string").map((part) => part.text).join("") : "";
	const exhausted = message.stopReason === "length";
	const pseudoToolOnly = /^\s*<tool_call>[\s\S]*<\/tool_call>\s*$/.test(output);
	if (!exhausted && !pseudoToolOnly) return undefined;
	return { ...message, moaOriginalStopReason: message.stopReason, stopReason: "error", errorMessage: exhausted ? "MoA角色输出达到长度上限，回复不完整；完整原文和用量保留，后续决策未启动。" : "MoA角色只输出伪工具调用文本，没有有效方案；完整原文和用量保留。" };
}

export default function registerMoaResultIntegrity(pi) {
	pi.on("message_end", (event) => {
		const message = moaTerminalIntegrity(event.message);
		if (message) return { message };
	});
}
