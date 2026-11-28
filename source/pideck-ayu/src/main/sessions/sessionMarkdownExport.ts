import { randomUUID } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { SessionConversationText } from "../pi/sessionConversationText";

/** Stage the Markdown alongside its destination so a failed read never replaces an existing export. */
export async function writeSessionMarkdown(destination: string, title: string, messages: AsyncIterable<SessionConversationText>, labels: Record<SessionConversationText["role"], string>, emptyMessage: string): Promise<void> {
	const staged = join(dirname(destination), ".pi-deveagent-export-" + randomUUID() + ".tmp");
	const handle = await open(staged, "wx", 0o600);
	try {
		try {
			const heading = title.replace(/\s+/g, " ").trim();
			await handle.writeFile("# " + heading + "\n");
			let wroteMessages = false;
			for await (const { role, text } of messages) {
				await handle.writeFile("\n## " + labels[role] + "\n\n" + text.trimEnd() + "\n");
				wroteMessages = true;
			}
			if (!wroteMessages) throw new Error(emptyMessage);
			await handle.sync();
		} finally {
			await handle.close();
		}
		await rename(staged, destination);
	} catch (error) {
		await rm(staged, { force: true }).catch(() => undefined);
		throw error;
	}
}
