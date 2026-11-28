const MIN_CONTENT_DELTA_SPAN_MS = 50;

/** Buffered replies provide latency, but their arrival times cannot measure generation speed. */
export function measuredOutputTokensPerSecond(outputTokens: number | undefined, generationMs: number, contentDeltaSpanMs: number): number | undefined {
	if (outputTokens === undefined || !Number.isFinite(outputTokens) || outputTokens <= 0) return undefined;
	if (!(generationMs >= contentDeltaSpanMs && contentDeltaSpanMs >= MIN_CONTENT_DELTA_SPAN_MS)) return undefined;
	return outputTokens * 1000 / generationMs;
}
