import type { PreviewRect } from "./browserPreview";

export type PreviewPageStamp = { url: string; width: number; height: number; scrollX: number; scrollY: number; timeOrigin: number };
export type PreviewRegionText = { text: string; tables: string[][][]; truncated: boolean; unavailable: boolean };
export const PREVIEW_REGION_TEXT_LIMIT = 8000;

export function previewPageStampScript(): string {
	return "({url:location.href,width:innerWidth,height:innerHeight,scrollX,scrollY,timeOrigin:performance.timeOrigin})";
}

export function parsePreviewPageStamp(value: unknown): PreviewPageStamp | undefined {
	if (!value || typeof value !== "object") return undefined;
	const item = value as Record<string, unknown>;
	if (typeof item.url !== "string" || typeof item.width !== "number" || typeof item.height !== "number" || typeof item.scrollX !== "number" || typeof item.scrollY !== "number" || typeof item.timeOrigin !== "number") return undefined;
	if (![item.width, item.height, item.scrollX, item.scrollY, item.timeOrigin].every(Number.isFinite) || item.width <= 0 || item.height <= 0) return undefined;
	return { url: item.url, width: item.width, height: item.height, scrollX: item.scrollX, scrollY: item.scrollY, timeOrigin: item.timeOrigin };
}

/** Serialized into the existing guest only on an explicit user action. No DOM writes, network or form values. */
export function extractPreviewRegion(input: { area: PreviewRect; stamp: PreviewPageStamp }): PreviewRegionText {
	const result: PreviewRegionText = { text: "", tables: [], truncated: false, unavailable: false };
	const stamp = input.stamp;
	if (location.href !== stamp.url || innerWidth !== stamp.width || innerHeight !== stamp.height || scrollX !== stamp.scrollX || scrollY !== stamp.scrollY || performance.timeOrigin !== stamp.timeOrigin) return { ...result, unavailable: true };
	const box = { left: input.area.x * innerWidth, top: input.area.y * innerHeight, right: (input.area.x + input.area.width) * innerWidth, bottom: (input.area.y + input.area.height) * innerHeight };
	let remaining = 8000;
	let visited = 0;
	let rangeReads = 0;
	const started = performance.now();
	const exceeded = () => visited >= 3000 || rangeReads >= 4000 || remaining <= 0 || performance.now() - started > 120;
	const intersects = (rect: DOMRect) => rect.width > 0 && rect.height > 0 && rect.right > box.left && rect.left < box.right && rect.bottom > box.top && rect.top < box.bottom;
	const inside = (rect: DOMRect) => rect.left >= box.left && rect.right <= box.right && rect.top >= box.top && rect.bottom <= box.bottom;
	const visible = (element: Element | null) => {
		for (let item = element, depth = 0; item && depth < 40; item = item.parentElement, depth++) {
			const style = getComputedStyle(item);
			if (style.display === "none" || style.visibility !== "visible" || style.opacity === "0" || item.hasAttribute("hidden")) return false;
		}
		return true;
	};
	const take = (text: string) => {
		const clean = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
		const limited = clean.slice(0, Math.min(remaining, 2000));
		if (limited.length < clean.length) result.truncated = true;
		remaining -= limited.length;
		return limited;
	};
	// Preserve selected table cells as rows instead of flattening them into prose.
	for (const table of document.querySelectorAll("table")) {
		if (exceeded() || result.tables.length >= 8) {
			result.truncated = true;
			break;
		}
		visited++;
		if (!intersects(table.getBoundingClientRect()) || !visible(table)) continue;
		const rows: string[][] = [];
		for (const row of table.rows) {
			if (exceeded() || rows.length >= 80) {
				result.truncated = true;
				break;
			}
			visited++;
			if (row.closest("table") !== table || !intersects(row.getBoundingClientRect()) || !visible(row)) continue;
			const cells: string[] = [];
			for (const cell of row.cells) {
				if (exceeded() || cells.length >= 20) {
					result.truncated = true;
					break;
				}
				visited++;
				if (intersects(cell.getBoundingClientRect()) && visible(cell)) cells.push(take(cell.innerText));
			}
			if (cells.length) rows.push(cells);
		}
		if (rows.length) result.tables.push(rows);
	}
	if (!document.body) return result;
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	const pieces: string[] = [];
	while (!exceeded()) {
		const node = walker.nextNode();
		if (!node) break;
		visited++;
		const parent = node.parentElement;
		if (!parent || parent.closest("table,script,style,noscript,template,textarea,input,select,option") || !visible(parent)) continue;
		const value = node.nodeValue ?? "";
		if (!value.trim()) continue;
		const range = document.createRange();
		const spans = [[0, Math.min(value.length, 16000)]];
		const selected: string[] = [];
		if (value.length > 16000) result.truncated = true;
		// Split intersected text ranges down to selected characters only when needed.
		// Fully enclosed spans are taken at once, so normal paragraphs remain cheap.
		while (spans.length && !exceeded()) {
			const [start, end] = spans.pop()!;
			range.setStart(node, start);
			range.setEnd(node, end);
			rangeReads++;
			const rects = [...range.getClientRects()];
			if (!rects.some(intersects)) continue;
			if (end - start <= 1 || rects.every(inside)) selected.push(value.slice(start, end));
			else {
				const middle = Math.floor((start + end) / 2);
				spans.push([middle, end], [start, middle]);
			}
		}
		const text = take(selected.join(""));
		if (text) pieces.push(text);
	}
	if (exceeded()) result.truncated = true;
	result.text = pieces.join("\n");
	return result;
}

export function previewRegionTextScript(area: PreviewRect, stamp: PreviewPageStamp): string {
	if (![area.x, area.y, area.width, area.height].every(Number.isFinite) || area.x < 0 || area.y < 0 || area.width <= 0 || area.height <= 0 || area.x + area.width > 1.001 || area.y + area.height > 1.001) throw new Error("INVALID_PREVIEW_REGION");
	return `(${extractPreviewRegion.toString()})(${JSON.stringify({ area, stamp })})`;
}

/** Guest output is untrusted; validate its shape and budget again before using it in a draft. */
export function parsePreviewRegionText(value: unknown): PreviewRegionText {
	const empty: PreviewRegionText = { text: "", tables: [], truncated: false, unavailable: true };
	if (!value || typeof value !== "object") return empty;
	const input = value as Record<string, unknown>;
	let remaining = PREVIEW_REGION_TEXT_LIMIT;
	let truncated = input.truncated === true;
	const take = (value: unknown) => {
		if (typeof value !== "string") return "";
		const part = value.slice(0, remaining).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
		remaining -= part.length;
		if (part.length < value.length) truncated = true;
		return part;
	};
	const text = take(input.text);
	const tables: string[][][] = [];
	if (Array.isArray(input.tables))
		for (const table of input.tables.slice(0, 8)) {
			if (!Array.isArray(table) || remaining <= 0) break;
			const rows: string[][] = [];
			for (const row of table.slice(0, 80)) if (Array.isArray(row) && remaining > 0) rows.push(row.slice(0, 20).map(take));
			if (rows.length) tables.push(rows);
		}
	return { text, tables, truncated, unavailable: input.unavailable === true };
}

export function formatPreviewRegionText(result: PreviewRegionText): string {
	const tableText = result.tables.map((table) => table.map((row) => row.map((cell) => cell.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n")).join("\n\n");
	return [result.text, tableText].filter(Boolean).join("\n\n").slice(0, PREVIEW_REGION_TEXT_LIMIT);
}

export async function evaluatePreviewRead(view: { executeJavaScript: (code: string) => Promise<unknown> }, script: string): Promise<unknown> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			view.executeJavaScript(script),
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error("PREVIEW_TEXT_TIMEOUT")), 1500);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

export async function readPreviewRegion(view: { executeJavaScript: (code: string) => Promise<unknown> }, area: PreviewRect, stamp: PreviewPageStamp): Promise<PreviewRegionText> {
	return parsePreviewRegionText(await evaluatePreviewRead(view, previewRegionTextScript(area, stamp)));
}
