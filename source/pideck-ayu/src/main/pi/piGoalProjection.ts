import { createReadStream } from "node:fs";
import { lstat, readFile, readdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import type { AgentRuntimeState, AgentTab } from "../../shared/types";

type GoalView = NonNullable<AgentRuntimeState["goal"]>;
type Entry = { id: string; parentId?: string | null; customType?: string; data?: Record<string, unknown> };
const focusCache = new Map<string, { stamp: string; focus?: Record<string, unknown> }>();

/** Read only the focus on this session's active branch. The project goal pool
 * can contain other conversations' goals; it is never used to infer ownership. */
async function sessionFocus(tab: AgentTab): Promise<Record<string, unknown> | undefined> {
	if (!tab.sessionPath || tab.sessionEnvironment === "wsl") return;
	const info = await lstat(tab.sessionPath);
	if (!info.isFile() || info.isSymbolicLink() || info.size > 64 * 1024 * 1024) return;
	const stamp = `${info.mtimeMs}:${info.size}:${tab.sessionId ?? ""}`;
	const cached = focusCache.get(tab.sessionPath);
	if (cached?.stamp === stamp) return cached.focus;
	const entries = new Map<string, Entry>();
	let leaf: string | undefined;
	let owner: string | undefined;
	const lines = createInterface({ input: createReadStream(tab.sessionPath), crlfDelay: Infinity });
	try {
		for await (const line of lines) {
			if (line.length > 1_000_000) return;
			let entry: Entry & { type?: string; leafId?: string };
			try {
				entry = JSON.parse(line);
			} catch {
				continue;
			}
			if (!entry || typeof entry !== "object") continue;
			if (entry.type === "session") {
				owner = entry.id;
				continue;
			}
			if (typeof entry.id !== "string") continue;
			entries.set(entry.id, { id: entry.id, parentId: entry.parentId, ...(entry.type === "custom" && entry.customType === "pi-goal-focus" ? { customType: entry.customType, data: entry.data } : {}) });
			if (entries.size > 100_000) return;
			leaf = entry.id;
		}
	} finally {
		lines.close();
	}
	if (tab.sessionId && owner !== tab.sessionId) return;
	const visited = new Set<string>();
	let focus: Record<string, unknown> | undefined;
	while (leaf && !visited.has(leaf)) {
		visited.add(leaf);
		const entry = entries.get(leaf);
		if (!entry) break;
		if (entry.customType === "pi-goal-focus") {
			focus = entry.data;
			break;
		}
		leaf = typeof entry.parentId === "string" ? entry.parentId : undefined;
	}
	if (focusCache.size >= 128) focusCache.delete(focusCache.keys().next().value!);
	focusCache.set(tab.sessionPath, { stamp, focus });
	return focus;
}

function metadataObject(text: string): Record<string, unknown> | undefined {
	let depth = 0,
		quoted = false,
		escaped = false;
	if (!text.startsWith("{")) return;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (escaped) escaped = false;
			else if (c === "\\") escaped = true;
			else if (c === '"') quoted = false;
			continue;
		}
		if (c === '"') quoted = true;
		else if (c === "{") depth++;
		else if (c === "}" && --depth === 0) return JSON.parse(text.slice(0, i + 1));
	}
}

export async function readPiGoalProjection(tab: AgentTab): Promise<GoalView | undefined> {
	try {
		const focus = await sessionFocus(tab);
		const id = focus?.focusedGoalId;
		if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id)) return;
		const root = typeof focus?.storageRoot === "string" && isAbsolute(focus.storageRoot) ? focus.storageRoot : join(tab.cwd, ".pi", "goals");
		if ((await lstat(root)).isSymbolicLink()) return;
		for (const directory of [root, join(root, "archived")]) {
			const names = await readdir(directory).catch(() => [] as string[]);
			for (const name of names.filter((name) => /^(?:active_goal|goal)_.*\.md$/.test(name) && name.endsWith(`_${id}.md`)).slice(0, 8)) {
				const path = join(directory, name);
				const info = await lstat(path);
				if (!info.isFile() || info.isSymbolicLink() || info.size > 1_000_000) continue;
				const goal = metadataObject(await readFile(path, "utf8"));
				if (!goal || goal.id !== id || typeof goal.objective !== "string" || !["active", "paused", "blocked", "budget_limited", "complete"].includes(String(goal.status))) continue;
				const tasks = (goal.taskList as { tasks?: { status?: string }[] } | undefined)?.tasks;
				return {
					refId: id,
					revision: typeof goal.revision === "number" ? goal.revision : 0,
					objective: goal.objective,
					phase: goal.status === "budget_limited" ? "paused" : (goal.status as GoalView["phase"]),
					source: "pi-goal-x",
					...(Array.isArray(tasks) ? { taskProgress: { completed: tasks.filter((task) => task.status === "complete").length, total: tasks.length } } : {}),
				};
			}
		}
	} catch {
		/* Read-only projection failures never change goal ownership or execution. */
	}
}
