import type { SessionModelPreference } from "../../shared/types";

export type HostPromptModelChange = {
	previous: SessionModelPreference;
	selected: SessionModelPreference;
	reason?: string;
};

const OPEN = "<pi-deveagent-display-v1>";
const CLOSE = "</pi-deveagent-display-v1>\n\n";

/** Pi owns persistence. Carry display data with the official prompt so reloads,
 * stopped-session viewers and pagination recover the same short user bubble. */
export function encodeHostPromptDisplay(displayText: string, instruction: string, modelChange?: HostPromptModelChange): string {
	// Ordinary user text already appears at the instruction tail. Record its length
	// instead of sending a second copy of a long document to the model.
	const display = instruction.endsWith(displayText) ? { displayTailLength: displayText.length } : { displayText };
	return `${OPEN}${JSON.stringify({ ...display, ...(modelChange ? { modelChange } : {}) })}${CLOSE}${instruction}`;
}

export function prependHostPromptInstruction(displayText: string, instruction: string, prefix: string): string {
	// Equal text is a literal user request, even when it happens to be an envelope.
	const existing = instruction.trim() !== displayText.trim() ? readHostPromptDisplay(instruction) : undefined;
	return encodeHostPromptDisplay(existing?.displayText ?? displayText, `${prefix}\n\n${existing?.instruction ?? instruction}`, existing?.modelChange);
}

export function readHostPromptDisplay(text: string): { displayText: string; instruction: string; modelChange?: HostPromptModelChange } | undefined {
	if (!text.startsWith(OPEN)) return;
	const end = text.indexOf(CLOSE, OPEN.length);
	if (end < OPEN.length) return;
	try {
		const data = JSON.parse(text.slice(OPEN.length, end));
		if (!data || typeof data !== "object") return;
		const instruction = text.slice(end + CLOSE.length);
		if (!instruction.trim()) return;
		let displayText: string;
		if (data.displayTailLength !== undefined) {
			if (data.displayText !== undefined || !Number.isSafeInteger(data.displayTailLength) || data.displayTailLength <= 0 || data.displayTailLength > instruction.length) return;
			displayText = instruction.slice(-data.displayTailLength);
		} else {
			if (typeof data.displayText !== "string") return;
			displayText = data.displayText;
		}
		if (!displayText.trim()) return;
		let modelChange: HostPromptModelChange | undefined;
		if (data.modelChange !== undefined) {
			const change = data.modelChange;
			const validModel = (model: SessionModelPreference) => model && [model.provider, model.modelId].every((value) => typeof value === "string" && value.trim() && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value)) && (model.modelName === undefined || (typeof model.modelName === "string" && model.modelName.length <= 200 && !/[\x00-\x1f\x7f]/.test(model.modelName)));
			if (!change || !validModel(change.previous) || !validModel(change.selected) || (change.reason !== undefined && (typeof change.reason !== "string" || !change.reason.trim() || change.reason.length > 200 || /[\x00-\x1f\x7f]/.test(change.reason)))) return;
			const copyModel = (model: SessionModelPreference): SessionModelPreference => ({ provider: model.provider, modelId: model.modelId, ...(model.modelName ? { modelName: model.modelName } : {}) });
			modelChange = { previous: copyModel(change.previous), selected: copyModel(change.selected), ...(change.reason ? { reason: change.reason } : {}) };
		}
		return { displayText, instruction, ...(modelChange ? { modelChange } : {}) };
	} catch { return; }
}
