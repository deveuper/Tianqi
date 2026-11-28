import { atom } from "jotai";

export type ResourceHubTab = "extensions" | "skills" | "mcp";
export type ResourceHubTarget = { tab: ResourceHubTab; view?: "local" | "store" };
export const resourceHubTargetAtom = atom<ResourceHubTarget | null>(null);
export const resourceHubLeaveGuardAtom = atom<((navigate: () => void, onCancel?: () => void) => void) | null>(null);
export const resourceHubInventoryRevisionAtom = atom(0);

/** All sidebar routes keep the existing configuration editor's save/discard guard. */
export const openResourceHubAtom = atom(null, (get, set, target: ResourceHubTarget | null) => {
	const navigate = () => set(resourceHubTargetAtom, target);
	const guard = get(resourceHubTargetAtom) ? get(resourceHubLeaveGuardAtom) : null;
	if (guard) guard(navigate);
	else navigate();
});

export const navigateFromResourceHubAtom = atom(null, (get, set, navigate: () => void) => {
	const leave = () => {
		set(resourceHubTargetAtom, null);
		navigate();
	};
	const guard = get(resourceHubTargetAtom) ? get(resourceHubLeaveGuardAtom) : null;
	if (guard) guard(leave);
	else leave();
});

/** Ask before any session creation or tab mutation, with cancellation observable by the caller. */
export const requestResourceHubLeaveAtom = atom(null, (get, set): Promise<boolean> => {
	const guard = get(resourceHubTargetAtom) ? get(resourceHubLeaveGuardAtom) : null;
	if (!guard) {
		set(resourceHubTargetAtom, null);
		return Promise.resolve(true);
	}
	return new Promise<boolean>((resolve) => {
		let settled = false;
		const finish = (allowed: boolean) => {
			if (settled) return;
			settled = true;
			if (allowed) set(resourceHubTargetAtom, null);
			resolve(allowed);
		};
		guard(
			() => finish(true),
			() => finish(false),
		);
	});
});
