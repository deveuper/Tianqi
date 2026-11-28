export const TOOL_OUTPUT_PAGE_SIZE = 32_768;

/** Display only: the complete tool result and its copy action remain unchanged. */
export function toolOutputPage(text: string, requested: number) {
	const count = Math.max(1, Math.ceil(text.length / TOOL_OUTPUT_PAGE_SIZE));
	const page = Math.min(count - 1, Math.max(0, Math.floor(Number.isFinite(requested) ? requested : 0)));
	const boundary = (index: number) => {
		const offset = Math.min(text.length, index * TOOL_OUTPUT_PAGE_SIZE);
		return offset > 0 && /[\uD800-\uDBFF]/.test(text[offset - 1]!) && /[\uDC00-\uDFFF]/.test(text[offset] ?? "") ? offset - 1 : offset;
	};
	return { text: text.slice(boundary(page), boundary(page + 1)), page, count };
}
