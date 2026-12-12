import path from "node:path";
import { stat } from "node:fs/promises";

/** Prevent accidental unfiltered recursive walks above the active project. This is not a permission grant. */
export async function moaSearchScopeFailure(tool, input, cwd, isDirectory = async (file) => (await stat(file)).isDirectory()) {
	if (!["grep", "find"].includes(tool) || typeof cwd !== "string") return undefined;
	const stripQuotes = (value) => value.replace(/^(["'])(.*)\1$/, "$2");
	const raw = typeof input?.path === "string" ? stripQuotes(input.path.trim()) : ".";
	const paths = /^[a-z]:[\\/]|^\\\\/i.test(cwd) ? path.win32 : path.posix;
	const current = paths.resolve(cwd);
	const target = paths.resolve(current, raw);
	const relative = paths.relative(target, current);
	if (!relative || relative === ".." || relative.startsWith(".." + paths.sep) || paths.isAbsolute(relative)) return undefined;
	const filter = tool === "grep" ? input?.glob : input?.pattern;
	// A real file-name filter such as *.ts or **/README.md narrows the walk;
	// '*' and '**/*' do not. No shell command parsing or invented depth options.
	if (typeof filter === "string" && /[^*?{}[\]\\/\s]/.test(filter)) return undefined;
	try { if (!(await isDirectory(target))) return undefined; } catch { return undefined; }
	return `MoA未执行此次无范围递归搜索：${target} 是当前项目 ${current} 的上级目录。请搜索当前项目、具体参考子目录/文件，或提供明确文件类型的glob；项目为空时直接说明缺少文件，不要搜索整个安装目录。`;
}

export default function registerMoaSearchScope(pi) {
	pi.on("tool_call", async (event, ctx) => {
		const reason = await moaSearchScopeFailure(event.toolName, event.input, ctx.cwd);
		if (reason) return { block: true, reason };
	});
}
