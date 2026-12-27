import type { PiDesktopApi } from "../../../../../preload";
import type { PiExtensionSummary } from "../../../../../shared/types";

export type ResourceUpdateKind = "package" | "builtinExtensions" | "builtinSkills" | "skill" | "mcp";
export type ResourceUpdateStatus = "available" | "current" | "different" | "manual" | "error" | "queued" | "running" | "paused" | "updated";
export type ResourceUpdateBranch = "main" | "dev";

export type ResourceUpdateRow = {
	id: string;
	name: string;
	kind: ResourceUpdateKind;
	status: ResourceUpdateStatus;
	current?: string;
	latest?: string;
	ref?: string;
	changed?: number;
	source?: string;
};

export function packageUpdateRows(packages: readonly PiExtensionSummary[]): ResourceUpdateRow[] {
	const external = packages.filter((item) => !item.builtIn);
	const owners = new Map<string, number>();
	for (const item of external) owners.set(item.source, (owners.get(item.source) ?? 0) + 1);
	return external.map((item) => {
		const singleOwner = item.scope === "user" && owners.get(item.source) === 1;
		const revisions = item.gitUpdate;
		const status = item.updateError || item.loadError ? "error" : revisions ? (revisions.currentCommit === revisions.remoteCommit ? "current" : "different")
			: item.hasUpdate && singleOwner ? "available" : item.hasUpdate === false && item.currentVersion && item.latestVersion ? "current" : "manual";
		return {
			id: `package:${item.id}`,
			name: item.packageName ?? item.source,
			kind: "package",
			status,
			current: revisions?.currentCommit.slice(0, 10) ?? item.currentVersion,
			latest: revisions?.remoteCommit.slice(0, 10) ?? item.latestVersion,
			ref: revisions ? revisions.ref ?? "HEAD" : undefined,
			source: item.source,
		};
	});
}

type ContentCheck = {
	ok: boolean;
	hasUpdate: boolean;
	localVersion?: string | null;
	remoteVersion?: string;
	changedFiles?: string[];
};

function contentRow(kind: "builtinExtensions" | "builtinSkills", branch: ResourceUpdateBranch, managed: boolean, check?: ContentCheck): ResourceUpdateRow {
	return {
		id: kind,
		name: "",
		kind,
		ref: branch,
		status: !check?.ok ? "error" : check.hasUpdate ? (managed ? "different" : "available") : "current",
		current: check?.localVersion ?? undefined,
		latest: check?.remoteVersion,
		changed: check?.changedFiles?.length,
	};
}

export async function readResourceUpdateRows(api: PiDesktopApi, branch: ResourceUpdateBranch, managed: boolean, refreshRemote = true): Promise<ResourceUpdateRow[]> {
	const [packages, extensions, skills, userSkills, mcp] = await Promise.allSettled([
		api.extensions.list(true, refreshRemote),
		api.extensions.builtInCheck(branch),
		api.contentStore.skillsCheck(branch),
		api.skills.list(),
		api.config.getMcp(),
	]);
	return [
		...(packages.status === "fulfilled" ? packageUpdateRows(packages.value.extensions) : [{ id: "package-error", kind: "package", name: "", status: "error" } as const]),
		contentRow("builtinExtensions", branch, managed, extensions.status === "fulfilled" ? extensions.value : undefined),
		contentRow("builtinSkills", branch, managed, skills.status === "fulfilled" ? skills.value : undefined),
		...(userSkills.status === "fulfilled" ? userSkills.value.skills.map((skill) => ({ id: `skill:${skill.id}`, kind: "skill", status: "manual", name: skill.name } as const)) : [{ id: "skills-error", kind: "skill", name: "", status: "error" } as const]),
		...(mcp.status === "fulfilled" && !mcp.value.writableError ? mcp.value.servers.map((server) => ({ id: `mcp:${server.name}`, kind: "mcp", name: server.name, status: "manual" } as const)) : [{ id: "mcp-error", kind: "mcp", name: "", status: "error" } as const]),
	];
}

/** Pause allows the active update to finish so an installer is never interrupted mid-write. */
export async function processResourceUpdateQueue(
	rows: readonly ResourceUpdateRow[],
	isPaused: () => boolean,
	apply: (row: ResourceUpdateRow) => Promise<"updated" | "current">,
	setStatus: (id: string, status: ResourceUpdateStatus) => void,
): Promise<readonly ResourceUpdateRow[]> {
	for (const [index, row] of rows.entries()) {
		if (isPaused()) {
			const remaining = rows.slice(index);
			for (const queued of remaining) setStatus(queued.id, "paused");
			return remaining;
		}
		setStatus(row.id, "running");
		try {
			setStatus(row.id, await apply(row));
		} catch {
			setStatus(row.id, "error");
		}
	}
	return [];
}
