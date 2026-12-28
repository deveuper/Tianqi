import { spawn, spawnSync } from 'node:child_process';
import { access, readdir, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

export const BOSS_PROVIDER_IDS = Object.freeze(['codex', 'claude', 'dsh', 'zcode']);

const providers = {
	codex: { label: 'Codex' },
	claude: { label: 'Claude Code' },
	dsh: { label: 'DeepSeek Harness', requiresNativeProfile: true },
	zcode: { label: 'ZCode', requiresNativeProfile: true },
};

const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nativeSessionPattern = {
	dsh: /^session-[\w-]{1,128}$/,
	zcode: /^sess_[\w-]{1,128}$/,
};
const maxPromptBytes = 512 * 1024;
const defaultOutputBytes = 4 * 1024 * 1024;
const defaultTimeoutMs = 5 * 60 * 1000;

// Carry OS basics and each CLI's native auth/routing inputs. Desktop bridges,
// parent agents' auth, Node preloads and the application environment stay local.
const systemEnv = /^(PATH|PATHEXT|HOME|USERPROFILE|USERNAME|USER|LOGNAME|LOCALAPPDATA|APPDATA|PROGRAMDATA|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|COMMONPROGRAMFILES(?:\(X86\))?|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|TEMP|TMP|TMPDIR|LANG|LC_[A-Z_]+|TZ|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_(FILE|DIR)|NODE_EXTRA_CA_CERTS|XDG_(CONFIG|DATA|CACHE|STATE|RUNTIME)_HOME)$/i;
const providerEnv = {
	codex: /^(CODEX_HOME|CODEX_API_KEY|OPENAI_API_KEY|OPENAI_BASE_URL)$/i,
	claude: /^(CLAUDE_CONFIG_DIR|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL)$/i,
	dsh: /^(DSH_HOME|DSH_TELEMETRY_DISABLED|DEEPSEEK_API_KEY|DEEPSEEK_BASE_URL)$/i,
	zcode: /^(ZCODE_HOME|ZCODE_DATA_BASE_DIR|ZCODE_PERSONAL_PROVIDER_CONFIG_FILE|ZCODE_BUILTIN_PROVIDER_CONFIG_FILE|ZCODE_MODEL_TELEMETRY_ENABLED|ZCODE_AUTO_UPDATE_ENABLED)$/i,
};

function runtimeEnv(provider, command) {
	return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => systemEnv.test(key) || providerEnv[provider].test(key))), ...command.env };
}

async function executable(file) {
	try {
		if (!(await stat(file)).isFile()) return false;
		await access(file, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

function systemRoot() {
	return isAbsolute(process.env.SystemRoot ?? '') ? process.env.SystemRoot : 'C:\\Windows';
}

async function findZCodeDesktop() {
	// The Windows installer uses this product id for its InstallLocation.
	const relativeKey = 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\268ce9e6-a30b-5890-ad18-d4b3ebba5377';
	for (const hive of ['HKCU', 'HKLM']) {
		const result = spawnSync(join(systemRoot(), 'System32', 'reg.exe'), ['query', `${hive}\\${relativeKey}`, '/v', 'InstallLocation'], {
			cwd: systemRoot(), encoding: 'utf8', windowsHide: true, timeout: 1000, maxBuffer: 32 * 1024,
		});
		const root = result.stdout?.match(/^\s*InstallLocation\s+REG_SZ\s+([^\r\n]+)$/m)?.[1]?.trim();
		if (!root || !isAbsolute(root)) continue;
		const cli = join(root, 'resources', 'glm', 'zcode.cjs');
		const builtinProvider = join(root, 'resources', 'config', 'provider', 'zcode-builtin.json');
		if (await executable(cli) && await executable(builtinProvider)) {
			return { file: process.execPath, args: [cli], env: { ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: builtinProvider } };
		}
	}
}

async function findDshDesktop(directories) {
	for (const directory of directories) {
		if (!await executable(join(directory, 'dsh.cmd'))) continue;
		// Resolve the shipped Desktop wrapper to its native Electron + Node entry
		// point. Generic .cmd/.ps1 files never receive the prompt or session ID.
		const root = join(directory, '..', '..', '..', '..');
		const file = join(root, 'DeepSeek Harness.exe');
		const asar = join(root, 'resources', 'app.asar');
		if (await executable(file) && await executable(asar)) {
			const cli = join(asar, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
			return { file, args: ['--expose-internals', cli], archive: asar, env: { ELECTRON_RUN_AS_NODE: '1' } };
		}
	}
}

async function resolveCommand(provider) {
	const win = process.platform === 'win32';
	const name = win ? `${provider}.exe` : provider;
	const directories = [...new Set((process.env.PATH ?? '').split(delimiter).map((item) => item.trim().replace(/^"(.*)"$/, '$1')))]
		.filter(isAbsolute).slice(0, 256);
	for (const dir of directories) {
		const candidate = join(dir, name);
		if (await executable(candidate)) return { file: candidate };
	}
	if (win && provider === 'codex' && isAbsolute(process.env.LOCALAPPDATA ?? '')) {
		const root = join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
		const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
		const candidates = await Promise.all(entries.filter((entry) => entry.isDirectory()).slice(0, 128).map(async (entry) => {
			const file = join(root, entry.name, name);
			const info = await stat(file).catch(() => undefined);
			return info?.isFile() ? { file, mtime: info.mtimeMs } : undefined;
		}));
		const candidate = candidates.filter(Boolean).sort((a, b) => b.mtime - a.mtime || a.file.localeCompare(b.file))[0];
		if (candidate) return { file: candidate.file };
	}
	if (provider === 'claude') {
		const candidate = join(homedir(), '.local', 'bin', name);
		if (await executable(candidate)) return { file: candidate };
	}
	if (win && provider === 'dsh') return findDshDesktop(directories);
	if (win && provider === 'zcode') return findZCodeDesktop();
}

function providerError(provider, code, detail) {
	const error = new Error(`${providers[provider]?.label ?? 'Boss'}：${detail}`);
	error.code = code;
	return error;
}

function stopTree(child) {
	if (!child.pid) return;
	if (process.platform === 'win32') {
		if (child.exitCode !== null || child.signalCode !== null) return;
		const stop = spawnSync(join(systemRoot(), 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {
			cwd: systemRoot(),
			stdio: 'ignore',
			windowsHide: true,
			timeout: 2500,
		});
		if (stop.status !== 0) child.kill();
		return;
	}
	try {
		process.kill(-child.pid, 'SIGKILL');
	} catch {
		child.kill('SIGKILL');
	}
}

function capture(provider, command, args, { cwd, stdin, signal, timeoutMs, maxOutputBytes, progress }) {
	return new Promise((resolve, reject) => {
		const cancelled = () => providerError(provider, 'BOSS_CANCELLED', '已取消本轮会话。');
		if (signal?.aborted) { reject(cancelled()); return; }
		const child = spawn(command.file, [...(command.args ?? []), ...args], {
			cwd,
			env: runtimeEnv(provider, command),
			stdio: ['pipe', 'pipe', 'pipe'],
			detached: process.platform !== 'win32',
			windowsHide: true,
		});
		const stdout = [];
		let stdoutBytes = 0;
		let outputBytes = 0;
		let failure;
		const timeout = setTimeout(() => stop(providerError(provider, 'BOSS_TIMEOUT', '本轮会话已超时。')), timeoutMs);
		const abort = () => stop(cancelled());
		signal?.addEventListener('abort', abort, { once: true });
		child.once('spawn', () => { if (!failure) progress?.started(); });
		function stop(error) {
			if (failure) return;
			failure = error;
			stopTree(child);
			child.stdin.destroy();
			child.stdout.destroy();
			child.stderr.destroy();
		}
		function count(chunk) {
			outputBytes += chunk.length;
			if (outputBytes > maxOutputBytes) stop(providerError(provider, 'BOSS_OUTPUT_LIMIT', 'CLI 输出超过本轮大小限制。'));
			return !failure;
		}
		child.stdout.on('data', (chunk) => {
			if (!count(chunk)) return;
			stdout.push(chunk);
			stdoutBytes += chunk.length;
			progress?.write(chunk);
		});
		child.stderr.on('data', count);
		child.stdin.on('error', (error) => {
			if (error.code !== 'EPIPE') stop(providerError(provider, 'BOSS_IO', '无法向 CLI 发送本轮输入。'));
		});
		child.once('error', (error) => {
			stop(providerError(provider, 'BOSS_LAUNCH', `无法启动 CLI（${error.code ?? 'spawn'}）。`));
		});
		child.once('exit', () => {
			// A descendant must not keep the provider's pipes open on POSIX.
			if (process.platform !== 'win32') stopTree(child);
		});
		child.once('close', (code, exitSignal) => {
			clearTimeout(timeout);
			signal?.removeEventListener('abort', abort);
			if (failure) { reject(failure); return; }
			if (code !== 0) {
				// Raw CLI diagnostics can contain prompts, credentials or account state.
				reject(providerError(provider, 'BOSS_EXIT', `CLI 运行失败（${exitSignal ?? code ?? '未知状态'}）。`));
				return;
			}
			resolve(Buffer.concat(stdout, stdoutBytes).toString('utf8'));
		});
		child.stdin.end(stdin, 'utf8');
		if (signal?.aborted) abort();
	});
}

// Only protocol event types and known public tool labels may reach the desktop.
const codexToolKinds = new Set(['command_execution', 'mcp_tool_call', 'web_search', 'file_change', 'collab_tool_call']);
const knownTools = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Bash', 'Edit', 'Write', 'read', 'grep', 'find', 'ls', 'bash', 'edit', 'write']);

export function isBossProgressTool(name) {
	return codexToolKinds.has(name) || knownTools.has(name);
}

function nativeProgress(provider, notify) {
	if (typeof notify !== 'function') return;
	let previous;
	const emit = (phase, tool) => {
		const key = phase + '/' + (tool ?? '');
		if (previous === key) return;
		previous = key;
		try { notify(tool ? { phase, tool } : { phase }); } catch { /* Observers cannot disrupt a native turn. */ }
	};
	const tool = name => emit('tool', knownTools.has(name) ? name : undefined);
	const inspect = event => {
		if (!event || typeof event !== 'object') return;
		if (provider === 'codex' && ['item.started', 'item.updated', 'item.completed'].includes(event.type)) {
			if (codexToolKinds.has(event.item?.type)) emit('tool', event.item.type);
			if (event.item?.type === 'agent_message' && event.item.text) emit('responding');
		} else if (provider === 'dsh') {
			if (event.type === 'tool_call') tool(event.tool);
			if (event.type === 'text' && event.text) emit('responding');
		} else if (provider === 'claude' && event.type === 'assistant' && Array.isArray(event.message?.content)) {
			for (const block of event.message.content) {
				if (block?.type === 'tool_use') tool(block.name);
				if (block?.type === 'text' && block.text) emit('responding');
			}
		}
	};
	// A CLI can split a UTF-8 character or write many lines per pipe chunk. Ignore
	// large individual lines for progress only; the final parser has its own cap.
	let parts = [], bytes = 0;
	return {
		started: () => emit('running'),
		write(chunk) {
			if (provider === 'zcode') return;
			let start = 0;
			while (start < chunk.length) {
				const newline = chunk.indexOf(10, start);
				const end = newline < 0 ? chunk.length : newline;
				bytes += end - start;
				if (bytes <= 96 * 1024) parts.push(chunk.subarray(start, end));
				else parts.length = 0;
				if (newline < 0) break;
				if (bytes && parts.length) {
					try { inspect(JSON.parse(Buffer.concat(parts, bytes).toString('utf8'))); } catch { /* Full output is validated at exit. */ }
				}
				parts = [];
				bytes = 0;
				start = newline + 1;
			}
		},
	};
}

const codexDisabledFeatures = [
	'shell_tool', 'unified_exec', 'hooks', 'plugins', 'remote_plugin', 'apps', 'browser_use', 'browser_use_external', 'in_app_browser', 'computer_use',
	'multi_agent', 'multi_agent_v2', 'memories', 'skill_search', 'skill_mcp_dependency_install',
];

const adapters = {
	codex: {
		probes: [
			{ args: ['exec', '--help'], features: ['--sandbox', '--json', '--ignore-user-config'] },
			{ args: ['exec', 'resume', '--help'], features: ['--json', '--config', 'stdin'] },
		],
		args(cwd, sessionId, _prompt, nativeProfile) {
			// --sandbox belongs to exec, and --json belongs to the selected command.
			// The explicit untrusted project decision suppresses workspace config.
			const project = JSON.stringify(process.platform === 'win32' ? cwd.replaceAll('\\', '/') : cwd);
			return ['exec', '-s', 'read-only', '-C', cwd, '--ignore-rules',
				...(nativeProfile ? [] : ['--ignore-user-config']),
				...codexDisabledFeatures.flatMap((feature) => ['--disable', feature]),
				'-c', 'approval_policy="never"', '-c', 'agents.enabled=false', '-c', 'notify=[]',
				...(nativeProfile ? [] : ['-c', 'mcp_servers={}']),
				'-c', 'web_search="disabled"', '-c', 'project_doc_max_bytes=0',
				'-c', `projects={${project}={trust_level="untrusted"}}`,
				...(sessionId ? ['resume', '--skip-git-repo-check', '--json', sessionId, '-'] : ['--skip-git-repo-check', '--json', '-'])];
		},
		parse(output) {
			let sessionId;
			let text;
			let usage;
			let completed = false;
			for (const line of output.split('\n')) {
				if (!line.trim()) continue;
				const event = JSON.parse(line);
				if (event.type === 'thread.started') {
					if (sessionId && sessionId !== event.thread_id) throw new Error('Session changed during the turn');
					sessionId = event.thread_id;
				}
				if (event.type === 'item.completed' && event.item?.type === 'agent_message') text = event.item.text;
				if (event.type === 'turn.completed') {
					completed = true;
					usage = usageFields(event.usage, 'cached_input_tokens');
				}
				if (event.type === 'turn.failed') throw new Error('Turn failed');
			}
			if (!completed) throw new Error('Missing completion');
			// Codex emits cumulative thread counts on exec resume.
			return { sessionId, text, usage, usageScope: 'native-session' };
		},
	},
	claude: {
		probes: [{ args: ['--help'], features: [
			'--print', '--output-format', '--resume', '--safe-mode', '--restricted', '--setting-sources', '--tools', '--strict-mcp-config', '--permission-prompts',
		] }],
		args(_cwd, sessionId, _prompt, nativeProfile, streamed) {
			return ['--print', '--output-format', streamed ? 'stream-json' : 'json', ...(streamed ? ['--verbose'] : []), '--safe-mode', '--no-chrome',
				...(nativeProfile ? ['--setting-sources', 'user'] : ['--restricted']),
				'--disable-slash-commands', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
				'--permission-mode', 'plan', '--permission-prompts', 'none',
				...(sessionId ? ['--resume', sessionId] : [])];
		},
		parse(output, streamed) {
			let event;
			if (streamed) {
				let sessionId;
				for (const line of output.split('\n')) {
					if (!line.trim()) continue;
					const next = JSON.parse(line);
					if (next.session_id) {
						if (sessionId && next.session_id !== sessionId) throw new Error('Session changed during the turn');
						sessionId = next.session_id;
					}
					if (next.type === 'result') {
						if (event) throw new Error('Duplicate result');
						event = next;
					}
				}
			} else event = JSON.parse(output);
			if (event?.type !== 'result' || event.subtype !== 'success' || event.is_error !== false) throw new Error('Turn failed');
			return { sessionId: event.session_id, text: event.result, usage: usageFields(event.usage, 'cache_read_input_tokens', 'cache_creation_input_tokens') };
		},
	},
	dsh: {
		// The global --help path returns before composing or mounting any profile.
		probes: [{ args: ['--help'], features: ['--profile', 'headless'] }],
		args(_cwd, sessionId) {
			return ['--profile', 'headless', '--json', '--permission-mode', 'read-only', '--approval-policy', 'ask',
				...(sessionId ? ['--session-id', sessionId] : []), '-'];
		},
		parse(output) {
			let sessionId;
			let text;
			const usages = [];
			for (const line of output.split('\n')) {
				if (!line.trim()) continue;
				const event = JSON.parse(line);
				if (event.type === 'session') {
					if (sessionId && sessionId !== event.sessionId) throw new Error('Session changed during the turn');
					sessionId = event.sessionId;
				}
				if (event.type === 'final') text = event.text;
				if (event.type === 'status' && event.phase === 'step_end') {
					usages.push(camelCaseUsage(event.usage));
				}
				if (event.type === 'error') throw new Error('Turn failed');
			}
			return { sessionId, text, usage: sumUsage(usages) };
		},
	},
	zcode: {
		probes: [{ args: ['--help'], features: ['--prompt', '--resume', '--json', '--mode', 'plan', '--workflow-mode', '--disallowed-tools'] }],
		args(cwd, sessionId, prompt) {
			// ZCode accepts prompts as one argv value and treats a leading slash
			// as a local command. Keep the fixed request prefix even on resume.
			const args = ['--mode', 'plan', '--json', '--no-color', '--workflow-mode', 'disabled',
				'--disallowed-tools', 'Agent Task CreateSession Bash PowerShell Write Edit NotebookEdit EnterPlanMode ExitPlanMode',
				'--cwd', cwd, ...(sessionId ? ['--resume', sessionId] : []), '--prompt', `Boss 请求：\n${prompt}`];
			// The OS command line has a smaller limit than the pipe transports.
			const win = process.platform === 'win32';
			const size = args.reduce((total, value) => total + (win ? value.length + (value.match(/["\\]/g)?.length ?? 0) : Buffer.byteLength(value, 'utf8')) + 3, 0);
			if (size > (win ? 27_000 : 100_000)) throw providerError('zcode', 'BOSS_INPUT', '输入超过 ZCode 的命令行限制。');
			return args;
		},
		parse(output) {
			const event = JSON.parse(output);
			if (event.error || event.success === false) throw new Error('Turn failed');
			return { sessionId: event.sessionId, text: event.response, usage: camelCaseUsage(event.usage) };
		},
	},
};

function usageFields(usage, cacheRead, cacheWrite) {
	return presentTokens({
		input: usage?.input_tokens,
		output: usage?.output_tokens,
		cacheRead: usage?.[cacheRead],
		cacheWrite: usage?.[cacheWrite],
	});
}

function camelCaseUsage(usage) {
	return presentTokens({ input: usage?.inputTokens, output: usage?.outputTokens, cacheRead: usage?.cacheReadTokens, cacheWrite: usage?.cacheWriteTokens });
}

function presentTokens(tokens) {
	const fields = Object.entries(tokens).filter(([, value]) => Number.isSafeInteger(value) && value >= 0);
	return fields.length ? Object.fromEntries(fields) : undefined;
}

function sumUsage(usages) {
	if (!usages.length || usages.some((usage) => !usage)) return undefined;
	return presentTokens(Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite'].map((key) => [key,
		usages.every((usage) => usage[key] !== undefined) ? usages.reduce((sum, usage) => sum + usage[key], 0) : undefined,
	])));
}

function ensureProvider(provider) {
	if (!BOSS_PROVIDER_IDS.includes(provider)) throw providerError(provider, 'BOSS_UNSUPPORTED', '未知外部助手。');
	return adapters[provider];
}

export function createBossProviderRunner({ commandFor = resolveCommand, timeoutMs = defaultTimeoutMs, maxOutputBytes = defaultOutputBytes } = {}) {
	const checked = new Map();
	async function requireCommand(provider, adapter, signal) {
		const command = await commandFor(provider);
		if (!command || !isAbsolute(command.file) || /\.(?:bat|cmd|ps1)$/i.test(command.file)) {
			throw providerError(provider, 'BOSS_NOT_INSTALLED', '找不到可直接运行的 CLI。');
		}
		// Node/Electron may stay unchanged across CLI upgrades. DSH's entry is
		// virtual, so track its containing archive instead of statting inside it.
		const entry = command.archive ?? command.args?.find(isAbsolute);
		const files = entry ? [command.file, entry] : [command.file];
		const stamps = await Promise.all(files.map(async (file) => {
			const info = await stat(file, { bigint: true }).catch(() => undefined);
			if (!info?.isFile()) throw providerError(provider, 'BOSS_NOT_INSTALLED', '找不到可直接运行的 CLI。');
			return [file, String(info.ino), String(info.mtimeNs), String(info.size)];
		}));
		const fingerprint = JSON.stringify([command.args, stamps]);
		const previous = checked.get(provider);
		if (previous?.fingerprint === fingerprint) return { command, supportsStream: previous.supportsStream };
		let supportsStream = false;
		try {
			for (const probe of adapter.probes) {
				const help = await capture(provider, command, probe.args, {
					cwd: dirname(command.file), signal, timeoutMs: 5000, maxOutputBytes: 256 * 1024,
				});
				if (!probe.features.every((feature) => help.includes(feature))) throw new Error('Unsupported options');
				if (provider === 'claude') supportsStream = help.includes('stream-json') && help.includes('--verbose');
			}
		} catch (error) {
			if (error.code === 'BOSS_CANCELLED') throw error;
			throw providerError(provider, 'BOSS_INCOMPATIBLE', '当前 CLI 版本缺少安全启动或结构化会话所需选项。');
		}
		checked.set(provider, { fingerprint, supportsStream });
		return { command, supportsStream };
	}

	return {
		async getBossProviderAvailability(provider) {
			const capability = !BOSS_PROVIDER_IDS.includes(provider) ? {} : providers[provider].requiresNativeProfile ? { requiresNativeProfile: true } : { supportsNativeProfile: true };
			try {
				await requireCommand(provider, ensureProvider(provider));
				return { available: true, ...capability };
			} catch (error) {
				return { available: false, reason: error.message, ...capability };
			}
		},
		async runBossProvider({ provider, cwd, prompt, sessionId, signal, onProgress, allowNativeProfile }) {
			const adapter = ensureProvider(provider);
			if (providers[provider].requiresNativeProfile && allowNativeProfile !== true) {
				throw providerError(provider, 'BOSS_PROFILE_PERMISSION', '需要为本次会话明确授权使用 CLI 的原生配置和权限。');
			}
			const idPattern = nativeSessionPattern[provider] ?? sessionPattern;
			if (sessionId !== undefined && (typeof sessionId !== 'string' || !idPattern.test(sessionId))) {
				throw providerError(provider, 'BOSS_SESSION', '外部会话 ID 无效。');
			}
			if (typeof prompt !== 'string' || !prompt.trim() || prompt.includes('\0') || Buffer.byteLength(prompt, 'utf8') > maxPromptBytes) {
				throw providerError(provider, 'BOSS_INPUT', '本轮输入为空或超过大小限制。');
			}
			if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw providerError(provider, 'BOSS_CWD', '项目目录必须是绝对路径。');
			const directory = await realpath(cwd).catch(() => undefined);
			if (!directory || !(await stat(directory).catch(() => undefined))?.isDirectory()) {
				throw providerError(provider, 'BOSS_CWD', '项目目录不可用。');
			}
			let args = adapter.args(directory, sessionId, prompt, allowNativeProfile === true, false);
			const { command, supportsStream } = await requireCommand(provider, adapter, signal);
			const streamed = supportsStream && typeof onProgress === 'function';
			if (streamed) args = adapter.args(directory, sessionId, prompt, allowNativeProfile === true, true);
			if (signal?.aborted) throw providerError(provider, 'BOSS_CANCELLED', '已取消本轮会话。');
			const output = await capture(provider, command, args, {
				cwd: directory, stdin: provider === 'zcode' ? undefined : prompt, signal, timeoutMs, maxOutputBytes, progress: nativeProgress(provider, onProgress),
			});
			let result;
			try {
				result = adapter.parse(output, streamed);
				if (typeof result.sessionId !== 'string' || !idPattern.test(result.sessionId) || typeof result.text !== 'string' || !result.text.trim()) throw new Error('Incomplete result');
			} catch {
				throw providerError(provider, 'BOSS_PROTOCOL', 'CLI 未返回有效的会话结果。');
			}
			if (sessionId && (providers[provider].requiresNativeProfile ? result.sessionId !== sessionId : result.sessionId.toLowerCase() !== sessionId.toLowerCase())) {
				throw providerError(provider, 'BOSS_SESSION', 'CLI 返回的会话 ID 与请求恢复的会话不一致。');
			}
			return result.usage ? result : { sessionId: result.sessionId, text: result.text };
		},
	};
}

export const { runBossProvider, getBossProviderAvailability } = createBossProviderRunner();
