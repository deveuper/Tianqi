/** Display budgets only; previews never rewrite or import the source spreadsheet. */
export const TABLE_PREVIEW_LIMITS = { bytes: 1024 * 1024, rows: 200, columns: 50, cellCharacters: 4096, totalCharacters: 200_000 } as const;

export function parseDelimitedPreview(text: string, delimiter: "," | "\t", sourceTruncated = false): { rows: string[][]; truncated: boolean; malformed: boolean } {
	const limits = TABLE_PREVIEW_LIMITS;
	const input = text.replace(/^\uFEFF/, "").slice(0, limits.bytes);
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = "";
	let column = 0;
	let characters = 0;
	let started = false;
	let quoted = false;
	let closedQuote = false;
	let truncated = sourceTruncated || text.length > limits.bytes;
	let malformed = false;
	const append = (character: string) => {
		started = true;
		if (column >= limits.columns || cell.length >= limits.cellCharacters || characters >= limits.totalCharacters) truncated = true;
		else {
			cell += character;
			characters++;
		}
	};
	const finishCell = () => {
		// A UTF-16 pair may straddle a display budget; do not render half an emoji.
		if (column < limits.columns) row.push(cell.replace(/[\uD800-\uDBFF]$/, ""));
		else truncated = true;
		column++;
		cell = "";
		started = false;
		closedQuote = false;
	};
	for (let index = 0; index < input.length; index++) {
		const character = input[index];
		if (quoted) {
			if (character === '"') {
				if (input[index + 1] === '"') {
					append('"');
					index++;
				} else {
					quoted = false;
					closedQuote = true;
				}
			} else append(character);
		} else if (character === delimiter) finishCell();
		else if (character === "\n" || character === "\r") {
			finishCell();
			rows.push(row);
			row = [];
			column = 0;
			if (character === "\r" && input[index + 1] === "\n") index++;
			if (rows.length === limits.rows) {
				if (index + 1 < input.length) truncated = true;
				break;
			}
		} else if (character === '"' && !started) {
			quoted = true;
			started = true;
		} else {
			if (closedQuote || character === '"') malformed = true;
			append(character);
		}
	}
	if (quoted && !sourceTruncated && text.length <= limits.bytes) malformed = true;
	if (rows.length < limits.rows && (started || column > 0)) {
		finishCell();
		rows.push(row);
	}
	return { rows, truncated, malformed };
}

function escapeHtml(value: string): string {
	const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
	return value.replace(/[&<>"']/g, (character) => entities[character]);
}

/** Pure rendering: no scripts, links, formula evaluation, network requests or dependencies. */
export function renderDelimitedPreview(bytes: Uint8Array, delimiter: "," | "\t", title: string, sourceTruncated = false): string {
	const bounded = bytes.subarray(0, TABLE_PREVIEW_LIMITS.bytes);
	const encoding = bounded[0] === 0xff && bounded[1] === 0xfe ? "utf-16le" : bounded[0] === 0xfe && bounded[1] === 0xff ? "utf-16be" : "utf-8";
	const clipped = sourceTruncated || bytes.length > bounded.length;
	// stream:true avoids a replacement glyph when the byte budget cuts a code point.
	const text = new TextDecoder(encoding).decode(bounded, { stream: clipped });
	const { rows, truncated, malformed } = parseDelimitedPreview(text, delimiter, clipped);
	const columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
	const header = `<tr><th scope="col">行</th>${Array.from({ length: columns }, (_, index) => `<th scope="col">${index + 1}</th>`).join("")}</tr>`;
	const body = rows.map((row, index) => `<tr><th scope="row">${index + 1}</th>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("");
	return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>
:root{color-scheme:light dark;font:14px system-ui,sans-serif}body{margin:20px;color:CanvasText;background:Canvas}h1{font-size:18px;font-weight:600;overflow-wrap:anywhere}p{line-height:1.6}.table{overflow:auto}table{border-collapse:collapse;font-size:13px}th,td{padding:7px 10px;border:1px solid color-mix(in srgb,CanvasText 20%,transparent);text-align:left;vertical-align:top}th{font-weight:600}td{white-space:pre-wrap;overflow-wrap:anywhere;min-width:70px;max-width:480px}.notice{border-inline-start:3px solid currentColor;padding-inline-start:10px}
</style></head><body><h1>${escapeHtml(title)}</h1><p>已显示 ${rows.length} 行 · ${columns} 列。预览上限：1 MiB / 200 行 / 50 列 / 单元格 4096 字符 / 总显示 200000 字符。</p>${truncated ? '<p class="notice">已截断：文件或表格内容超过预览上限；完整数据请在原文件中查看。</p>' : ""}${malformed ? '<p class="notice">引号格式不完整或异常；下表仅供预览，请核对原文件。</p>' : ""}${rows.length ? `<div class="table"><table><thead>${header}</thead><tbody>${body}</tbody></table></div>` : "<p>无数据</p>"}</body></html>`;
}
