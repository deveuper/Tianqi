import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { getLocalHome, isManagedDistribution, resolveManagedPiRuntime } from "../localProfile";
import type { PiCliUpdateResult } from "../../shared/types";
import type { PiUpdateProgress } from "../../shared/types/app";
import { parsePiUpdateProgress } from "../../shared/piUpdateProgress";

const execFileAsync = promisify(execFile);

/** Called only by the explicit update action; never by a background version check. */
export async function updateManagedPi(version: string, onProgress?: (progress: PiUpdateProgress) => void): Promise<PiCliUpdateResult> {
	if (!isManagedDistribution()) throw new Error("Managed Pi updates are only available in the local distribution");
	if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("An exact stable Pi release version is required");
	const home = getLocalHome();
	const runtime = resolveManagedPiRuntime(home);
	const script = join(home, "scripts", "pi-runtime.mjs");
	const options = { cwd: home, env: process.env, windowsHide: true, timeout: 20 * 60_000, maxBuffer: 1024 * 1024 };
	let result;
	try {
		const pending = execFileAsync(runtime.node, [script, "install", "--version", version, "--yes"], options);
		let buffer = "";
		pending.child?.stderr?.on("data", (chunk) => {
			buffer += String(chunk);
			let at: number;
			while ((at = buffer.indexOf("\n")) >= 0) {
				const progress = parsePiUpdateProgress(buffer.slice(0, at).trimEnd());
				buffer = buffer.slice(at + 1);
				if (progress) onProgress?.(progress);
			}
			if (buffer.length > 8192) buffer = "";
		});
		result = await pending;
	} catch (error) {
		const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr).split(/\r?\n/).filter((line) => !parsePiUpdateProgress(line)).join("\n").trim() : "";
		throw new Error(stderr || (error instanceof Error ? error.message : String(error)));
	}
	const outcome: unknown = JSON.parse(result.stdout);
	if (!outcome || typeof outcome !== "object" || !("updated" in outcome) || typeof outcome.updated !== "boolean" || !("version" in outcome) || outcome.version !== version) throw new Error("Managed Pi updater returned an invalid result");
	const activated = resolveManagedPiRuntime(home);
	if (activated.version !== version) throw new Error(`Managed Pi update did not activate ${version}; active version is ${activated.version}`);
	const actual = await execFileAsync(activated.node, [activated.cli, "--version"], { ...options, timeout: 30_000 });
	if (actual.stdout.trim() !== version) throw new Error(`Activated Pi CLI version differs from ${version}: ${actual.stdout.trim()}`);
	onProgress?.({ phase: "done" });
	return { command: `managed Pi install ${version}`, output: result.stdout.trim(), updated: outcome.updated };
}
