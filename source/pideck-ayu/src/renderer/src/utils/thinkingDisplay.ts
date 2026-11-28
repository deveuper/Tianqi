/**
 * Derive the thinking-level text from PiDeck's saved selection.
 * Runtime telemetry remains available elsewhere, but cannot replace the user preference shown
 * in the composer or picker.
 */
export type ThinkingDisplayResult = {
	levels: string[];
	pending: false;
};

export function computeThinkingDisplay(current: string | undefined): ThinkingDisplayResult {
	return {
		levels: current ? [current] : [],
		pending: false,
	};
}

const THINKING_LEVEL_ORDER = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** Match Pi's nearest supported level without dropping a provider's future/native ids. */
export function clampThinkingLevelToAllowed(level: string | undefined, allowedLevels?: readonly string[] | readonly { value: string }[]): string | undefined {
	if (!level || allowedLevels === undefined) return level;
	const allowed = allowedLevels.map((item) => (typeof item === "string" ? item : item.value));
	if (allowed.includes(level)) return level;
	const index = THINKING_LEVEL_ORDER.indexOf(level);
	if (index !== -1) {
		// Pi searches upward first, then downward when the model has no higher level.
		for (let i = index + 1; i < THINKING_LEVEL_ORDER.length; i++) {
			if (allowed.includes(THINKING_LEVEL_ORDER[i])) return THINKING_LEVEL_ORDER[i];
		}
		for (let i = index - 1; i >= 0; i--) {
			if (allowed.includes(THINKING_LEVEL_ORDER[i])) return THINKING_LEVEL_ORDER[i];
		}
	}
	return allowed[0];
}

/**
 * 底栏/选择器当前思考档位只读取会话保存的用户选择或引导页默认。
 * 已知模型能力时展示可用档位，不把 runtime 遥测值写回用户偏好。
 */
export function resolveComposerThinkingLevel(input: { record?: string; fallback?: string; allowedLevels?: readonly string[] | readonly { value: string }[] }): string | undefined {
	return clampThinkingLevelToAllowed(input.record ?? input.fallback, input.allowedLevels);
}
