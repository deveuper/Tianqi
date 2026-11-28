export type MoaWidgetSection = { title: string; lines: string[] };

const SECTION_TITLES = new Set(["角色与模型：", "阶段进展：", "各 Agent 输出摘要："]);

export function splitMoaWidgetLines(lines: readonly string[]): { summary: string[]; sections: MoaWidgetSection[] } {
	const summary: string[] = [];
	const sections: MoaWidgetSection[] = [];
	let current: MoaWidgetSection | undefined;
	for (const line of lines) {
		if (SECTION_TITLES.has(line)) {
			current = { title: line.slice(0, -1), lines: [] };
			sections.push(current);
		} else if (current) {
			current.lines.push(line);
		} else {
			summary.push(line);
		}
	}
	return { summary, sections };
}
