import { atom, type Getter, type Setter } from "jotai";
import type { PiDesktopApi } from "../../../../../preload";
import { computerPluginUpdateStatusAtom, workingAgentsAtom } from "../../../atoms/computer-plugin-atoms";
import { extensionInventoryMutationCountAtom, extensionInventoryRevisionAtom } from "../../../atoms/extension-inventory-atoms";
import { processResourceUpdateQueue, readResourceUpdateRows, type ResourceUpdateBranch, type ResourceUpdateRow } from "./resourceUpdateQueue";

export const resourceUpdateStateAtom = atom({
	rows: [] as ResourceUpdateRow[],
	branch: "main" as ResourceUpdateBranch,
	checking: false,
	running: false,
	pauseRequested: false,
	remaining: [] as readonly ResourceUpdateRow[],
	checkedAt: 0,
	failed: false,
});

export const resourceUpdateBlockedAtom = atom((get) =>
	get(workingAgentsAtom) || get(extensionInventoryMutationCountAtom) > 0 || get(computerPluginUpdateStatusAtom).phase === "updating");

export const checkResourceUpdatesAtom = atom(null, async (get, set, api: PiDesktopApi, branch: ResourceUpdateBranch, managed: boolean, force: boolean = false) => {
	const previous = get(resourceUpdateStateAtom);
	if (previous.checking || previous.running || previous.remaining.length) return;
	if (!force && previous.branch === branch && Date.now() - previous.checkedAt < 180_000) return;
	set(resourceUpdateStateAtom, { ...previous, branch, checking: true, failed: false });
	try {
		const rows = await readResourceUpdateRows(api, branch, managed, force);
		set(resourceUpdateStateAtom, (state) => ({ ...state, rows, checking: false, checkedAt: Date.now() }));
	} catch {
		set(resourceUpdateStateAtom, (state) => ({ ...state, checking: false, failed: true }));
	}
});

// Keep the old results until the provider change is saved. Never run a paused queue against a new registry.
export const switchResourceRegistryAtom = atom(null, async (get, set, api: PiDesktopApi, managed: boolean, commit: () => Promise<boolean>) => {
	const previous = get(resourceUpdateStateAtom);
	if (previous.checking || previous.running || previous.remaining.length || get(resourceUpdateBlockedAtom)) return;
	set(resourceUpdateStateAtom, { ...previous, checking: true, failed: false });
	set(extensionInventoryMutationCountAtom, (value) => value + 1);
	let saved = false;
	try {
		saved = await commit();
	} catch {
		// Keep the current registry and allow a retry.
	} finally {
		set(extensionInventoryMutationCountAtom, (value) => Math.max(0, value - 1));
		set(resourceUpdateStateAtom, saved ? { ...previous, rows: [], checkedAt: 0, failed: false } : { ...previous, failed: true });
	}
	if (saved) {
		set(extensionInventoryRevisionAtom, (value) => value + 1);
		await set(checkResourceUpdatesAtom, api, previous.branch, managed, true);
	}
});

async function applyResourceUpdate(api: PiDesktopApi, row: ResourceUpdateRow, branch: ResourceUpdateBranch, set: Setter): Promise<"updated" | "current"> {
	if (row.kind === "package" && row.source) {
		const result = await api.extensions.updateOne(row.source, true, row.latest);
		const current = result.installedVersion;
		if (current) {
			set(resourceUpdateStateAtom, (state) => ({
				...state, rows: state.rows.map((item) => item.id === row.id ? { ...item, current } : item),
			}));
		}
		if (result.failed || !current) throw new Error("Update failed");
		return result.updated ? "updated" : "current";
	}
	const result = row.kind === "builtinExtensions" ? await api.extensions.builtInUpdate(branch) : await api.contentStore.skillsUpdate(branch);
	if (!result.ok) throw new Error("Update failed");
	return result.updated ? "updated" : "current";
}

async function runQueue(get: Getter, set: Setter, api: PiDesktopApi, ids?: readonly string[]) {
	const previous = get(resourceUpdateStateAtom);
	if (previous.checking || previous.running || get(resourceUpdateBlockedAtom)) return;
	const queue = ids ? previous.rows.filter((row) => row.status === "available" && ids.includes(row.id)) : previous.remaining;
	if ((ids && previous.remaining.length) || !queue.length) return;
	const pending = new Set(queue.map((row) => row.id));
	set(resourceUpdateStateAtom, { ...previous, running: true, pauseRequested: false, remaining: [], rows: previous.rows.map((row) => pending.has(row.id) ? { ...row, status: "queued" as const } : row) });
	set(extensionInventoryMutationCountAtom, (value) => value + 1);
	try {
		const remaining = await processResourceUpdateQueue(
			queue,
			() => get(resourceUpdateStateAtom).pauseRequested || get(workingAgentsAtom),
			(row) => applyResourceUpdate(api, row, previous.branch, set),
			(id, status) => set(resourceUpdateStateAtom, (state) => ({
				...state,
				rows: state.rows.map((row) => row.id === id ? { ...row, status } : row),
			})),
		);
		set(resourceUpdateStateAtom, (state) => ({ ...state, remaining }));
	} finally {
		set(extensionInventoryMutationCountAtom, (value) => Math.max(0, value - 1));
		set(extensionInventoryRevisionAtom, (value) => value + 1);
		set(resourceUpdateStateAtom, (state) => ({ ...state, running: false, pauseRequested: false }));
	}
}

export const runResourceUpdateQueueAtom = atom(null, runQueue);

export const pauseResourceUpdateQueueAtom = atom(null, (_get, set) => {
	set(resourceUpdateStateAtom, (state) => state.running ? { ...state, pauseRequested: true } : state);
});

export const clearResourceUpdateQueueAtom = atom(null, (get, set) => {
	const state = get(resourceUpdateStateAtom);
	if (!state.running && state.remaining.length) {
		set(resourceUpdateStateAtom, {
			...state,
			remaining: [],
			rows: state.rows.map((row) => row.status === "paused" ? { ...row, status: "available" as const } : row),
		});
	}
});
