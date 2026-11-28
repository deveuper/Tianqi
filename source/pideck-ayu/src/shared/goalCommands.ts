import type { PiCommand } from "./types/app";

export type GoalControlAction = "pause" | "resume" | "stop" | "clear";

/** Prefer explicit commands exposed by the loaded extension. A bare /goal is
 * also a creation command, so its legacy control arguments require a real
 * PiDeck goal widget; registration of /goal alone is insufficient evidence. */
export function resolveGoalControlCommand(commands: readonly PiCommand[], action: GoalControlAction, hasPiDeckGoalWidget = false): { message: string; commandName: string } | undefined {
	const registered = new Set(commands.filter((command) => command.source === "extension").map((command) => command.name));
	const commandName = action === "stop" ? "goal-pause" : `goal-${action}`;
	if (registered.has(commandName)) return { message: `/${commandName}`, commandName };
	if (hasPiDeckGoalWidget && registered.has("goal")) return { message: `/goal ${action}`, commandName: "goal" };
	return undefined;
}
