/** This distribution borrows DSH implementation ideas, but runs only official Pi.
 * The native launcher supplies this flag independently of the user's saved settings.
 * Upstream/development harnesses without the flag retain their original backend.
 */
export function isDshAllowedInEdition(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.PIAGENT_MANAGED_DISTRIBUTION !== "1";
}

/** Reject before network, dialogs, profile mutations or process creation. */
export function requireDshEdition(env: NodeJS.ProcessEnv = process.env): void {
	if (!isDshAllowedInEdition(env)) throw new Error("DSH_BACKEND_DISABLED_IN_THIS_EDITION");
}
