export const NATIVE_EDIT_COMMANDS = ["undo", "redo", "cut", "copy", "paste", "selectAll"] as const;
export type NativeEditCommand = (typeof NATIVE_EDIT_COMMANDS)[number];

/** Only native editing operations can cross this IPC boundary. */
export function isNativeEditCommand(value: unknown): value is NativeEditCommand {
	return NATIVE_EDIT_COMMANDS.some((command) => command === value);
}
