import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BOSS_PROVIDER_IDS, createBossProviderRunner } from './bossProviders.mjs';

// Execute the test fixture through real stdin/stdout and per-project native
// session files. The fixture validates safety arguments before doing any work.
const fixture = String.raw`
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const [provider, ...args] = process.argv.slice(2);
if (args.includes('--help')) {
	const help = {
		codex: '--sandbox --json --ignore-user-config --config stdin',
		claude: '--print --output-format --resume --safe-mode --restricted --setting-sources --tools --strict-mcp-config --permission-prompts',
		dsh: '--profile headless',
		zcode: '--prompt --resume --json --mode plan --workflow-mode --disallowed-tools',
	};
	console.log(help[provider] + (provider === 'claude' && fs.existsSync(__filename + '.stream') ? ' --verbose stream-json' : ''));
	process.exit(0);
}
let sessionId, prompt;
const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
if (provider === 'codex') {
	assert.deepEqual(args.slice(0, 5), ['exec', '-s', 'read-only', '-C', process.cwd()]);
	for (const flag of ['hooks', 'plugins', 'apps', 'shell_tool', 'unified_exec', 'agents.enabled=false', 'web_search="disabled"', 'approval_policy="never"', 'notify=[]']) assert.ok(args.includes(flag), flag);
	assert.ok(args.some(arg => arg.startsWith('projects={') && arg.endsWith('={trust_level="untrusted"}}')));
	if (args.includes('resume')) {
		const rest = args.slice(args.indexOf('resume') + 1);
		assert.deepEqual(rest, ['--skip-git-repo-check', '--json', rest[2], '-']);
		sessionId = rest[2];
	}
} else if (provider === 'claude') {
	for (const flag of ['--print', '--safe-mode', '--no-chrome', '--disable-slash-commands', '--strict-mcp-config']) assert.ok(args.includes(flag), flag);
	const streamed = fs.existsSync(__filename + '.stream');
	assert.equal(option('--output-format'), streamed ? 'stream-json' : 'json');
	assert.equal(args.includes('--verbose'), streamed);
	assert.equal(option('--permission-mode'), 'plan');
	assert.equal(option('--permission-prompts'), 'none');
	assert.equal(option('--tools'), '');
	assert.deepEqual(JSON.parse(option('--mcp-config')), { mcpServers: {} });
	sessionId = option('--resume');
} else if (provider === 'dsh') {
	assert.deepEqual(args.slice(0, 7), ['--profile', 'headless', '--json', '--permission-mode', 'read-only', '--approval-policy', 'ask']);
	assert.equal(args.at(-1), '-');
	sessionId = option('--session-id');
} else {
	assert.equal(option('--mode'), 'plan');
	assert.equal(option('--workflow-mode'), 'disabled');
	assert.equal(option('--cwd'), process.cwd());
	assert.ok(!args.includes('--browser-use'));
	assert.ok(option('--disallowed-tools').includes('Bash'));
	assert.ok(option('--prompt').startsWith('Boss 请求：\n'));
	prompt = option('--prompt').split('\n').slice(1).join('\n');
	sessionId = option('--resume');
}
assert.equal(process.env.PI_BOSS_TEST_PARENT_SECRET, undefined);
const stdin = fs.readFileSync(0, 'utf8');
if (prompt === undefined) prompt = stdin;
else assert.equal(stdin, '');
assert.ok(!args.includes(prompt));
if (provider === 'codex') assert.equal(args.includes('--ignore-user-config'), prompt !== 'optional native profile');
if (provider === 'claude') {
	assert.equal(args.includes('--restricted'), prompt !== 'optional native profile');
	assert.equal(option('--setting-sources'), prompt === 'optional native profile' ? 'user' : undefined);
}
if (prompt === 'exit') {
	console.error('untrusted stderr fixture-sentinel-secret');
	process.exit(37);
}
if (prompt === 'malformed') {
	console.log('bad fixture-sentinel-secret');
	process.exit(0);
}
if (prompt === 'stdin-no-session') process.exit(0);
if (prompt === 'output-limit-stdout') {
	process.stdout.write('🧠'.repeat(4096));
	return;
}
if (prompt === 'output-limit-stderr') {
	process.stderr.write('🧠'.repeat(4096));
	return;
}
if (prompt === 'hang' || prompt === 'tree') {
	if (prompt === 'tree') {
		const descendant = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
		fs.writeFileSync('fixture-child.pid', String(descendant.pid));
	}
	setInterval(() => {}, 1000);
	return;
}
const previous = sessionId ? fs.readFileSync(sessionId + '.fixture', 'utf8') : '';
const turns = previous ? 2 : 1;
sessionId ??= (provider === 'dsh' ? 'session-' : provider === 'zcode' ? 'sess_' : '') + randomUUID();
const text = previous ? previous + ' ↪ ' + prompt : prompt;
fs.writeFileSync(sessionId + '.fixture', text, 'utf8');
if (prompt === 'wrong-session') sessionId = randomUUID();
let events;
if (prompt === 'live progress') {
	const privateData = 'fixture-sentinel-secret 🧠';
	const tool = provider === 'codex'
		? { type: 'item.started', item: { type: 'command_execution', command: privateData } }
		: provider === 'dsh'
			? { type: 'tool_call', tool: privateData, input: { value: privateData } }
			: { type: 'assistant', message: { content: [{ type: 'tool_use', name: privateData, input: privateData }] } };
	const reply = provider === 'codex'
		? { type: 'item.updated', item: { type: 'agent_message', text: privateData } }
		: provider === 'dsh' ? { type: 'text', text: privateData }
			: { type: 'assistant', message: { content: [{ type: 'text', text: privateData }] } };
	const raw = Buffer.from([tool, tool, reply].map(event => JSON.stringify(event)).join('\r\n') + '\r\n');
	const split = raw.indexOf(Buffer.from('🧠')) + 1;
	process.stdout.write(raw.subarray(0, split));
	setTimeout(() => process.stdout.write(raw.subarray(split)), 10);
}
if (provider === 'codex') events = [
	{ type: 'thread.started', thread_id: sessionId },
	{ type: 'item.completed', item: { type: 'agent_message', text: 'intermediate' } },
	{ type: 'item.completed', item: { type: 'agent_message', text } },
	{ type: 'turn.completed', usage: { input_tokens: 40 * turns, cached_input_tokens: 30 * turns, output_tokens: 5 * turns } },
];
if (provider === 'claude') events = [{
	type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: text,
	usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 30, cache_creation_input_tokens: 8 },
}];
if (provider === 'dsh') events = [
	{ type: 'session', sessionId, cwd: process.cwd() },
	{ type: 'status', phase: 'step_end', usage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3 } },
	{ type: 'status', phase: 'step_end', usage: { inputTokens: 20, outputTokens: 6, cacheReadTokens: 7 } },
	{ type: 'final', text },
];
if (provider === 'zcode') events = [{ sessionId, response: text, projection: { status: 'idle' }, usage: { source: 'provider', inputTokens: 23, outputTokens: 4, cacheReadTokens: 11, cacheWriteTokens: 0 } }];
const output = Buffer.from(events.map(event => JSON.stringify(event)).join('\r\n'), 'utf8');
if (prompt === 'live progress') {
	const timer = setInterval(() => {
		if (!fs.existsSync('finish-' + provider)) return;
		clearInterval(timer);
		process.stdout.write(output);
	}, 25);
	return;
}
const split = output.indexOf(Buffer.from('🧠'));
if (split < 0) {
	process.stdout.write(output);
} else {
	process.stdout.write(output.subarray(0, split + 1));
	setTimeout(() => process.stdout.write(output.subarray(split + 1)), 20);
}
`;

async function setup(t, options) {
	const root = await mkdtemp(join(tmpdir(), 'boss CLI fixture '));
	t.after(() => rm(root, { recursive: true, force: true }));
	const cwd = join(root, '项目 A');
	const otherCwd = join(root, '项目 B');
	const script = join(root, 'native CLI.cjs');
	await Promise.all([mkdir(cwd), mkdir(otherCwd), writeFile(script, fixture)]);
	const { runBossProvider, getBossProviderAvailability } = createBossProviderRunner({
		commandFor: async (provider) => ({ file: process.execPath, args: [script, provider] }),
		...options,
	});
	return { cwd, otherCwd, script, runBossProvider, getBossProviderAvailability };
}

test('rechecks a replaced CLI script before reporting availability or handing off a task', async (t) => {
	const { cwd, script, runBossProvider, getBossProviderAvailability } = await setup(t);
	const provider = 'zcode';
	assert.equal((await getBossProviderAvailability(provider)).available, true);
	// Keep the same Node host and path, but remove a required option from the CLI's help.
	await writeFile(script, fixture.replace('--disallowed-tools', ''));
	assert.equal((await getBossProviderAvailability(provider)).available, false);
	await assert.rejects(runBossProvider({ provider, cwd, prompt: 'blocked', allowNativeProfile: true }), { code: 'BOSS_INCOMPATIBLE' });
	await writeFile(script, fixture);
	assert.equal((await getBossProviderAvailability(provider)).available, true);
});

test('reuses DSH probes only while the desktop archive is unchanged', async (t) => {
	const { cwd, script } = await setup(t);
	const archive = join(cwd, 'app.asar');
	const { getBossProviderAvailability } = createBossProviderRunner({
		commandFor: () => ({ file: process.execPath, args: [script, 'dsh'], archive }),
	});
	await writeFile(archive, 'v1');
	await writeFile(script, "require('node:fs').appendFileSync(__filename + '.probes', 'x');\n" + fixture);
	const check = async () => assert.equal((await getBossProviderAvailability('dsh')).available, true);
	await check();
	await check();
	assert.equal(await readFile(script + '.probes', 'utf8'), 'x');
	await writeFile(archive, 'updated');
	await check();
	assert.equal(await readFile(script + '.probes', 'utf8'), 'xx');
});

test('native progress reaches the caller before completion without exposing output, IDs or custom tool names', async (t) => {
	const { cwd, script, runBossProvider } = await setup(t);
	await writeFile(script + '.stream', '');
	await Promise.all(['codex', 'claude', 'dsh'].map(async (provider) => {
		const progress = [];
		const pending = runBossProvider({ provider, cwd, prompt: 'live progress', allowNativeProfile: provider === 'dsh', onProgress(event) { progress.push(event); } });
		void pending.catch(() => {});
		try {
			const until = Date.now() + 3500;
			while (!progress.some(event => event.phase === 'responding') && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20));
			assert.deepEqual(progress, [{ phase: 'running' }, { phase: 'tool', ...(provider === 'codex' ? { tool: 'command_execution' } : {}) }, { phase: 'responding' }], provider);
		} finally {
			await writeFile(join(cwd, 'finish-' + provider), '');
			await pending;
		}
		assert.equal((await pending).text, 'live progress');
	}));
});

test('native protocols preserve two-turn conversations and separate providers and workspaces', async (t) => {
	const { cwd, otherCwd, runBossProvider, getBossProviderAvailability } = await setup(t);
	const old = process.env.PI_BOSS_TEST_PARENT_SECRET;
	process.env.PI_BOSS_TEST_PARENT_SECRET = 'fixture-sentinel-secret';
	t.after(() => {
		if (old === undefined) delete process.env.PI_BOSS_TEST_PARENT_SECRET;
		else process.env.PI_BOSS_TEST_PARENT_SECRET = old;
	});
	const ids = new Set();
	await Promise.all(BOSS_PROVIDER_IDS.map(async (provider) => {
		const native = ['dsh', 'zcode'].includes(provider);
		assert.deepEqual(await getBossProviderAvailability(provider), { available: true, ...(native ? { requiresNativeProfile: true } : { supportsNativeProfile: true }) });
		const prompt = '/help 🧠\n%PATH% "quotes" $() & | > < ^';
		const progress = [];
		const first = await runBossProvider({ provider, cwd, prompt, allowNativeProfile: native, onProgress: (event) => progress.push(event) });
		assert.deepEqual(progress, provider === 'codex' ? [{ phase: 'running' }, { phase: 'responding' }] : [{ phase: 'running' }]);
		assert.equal(first.text, prompt);
		ids.add(first.sessionId);
		const resumed = await runBossProvider({ provider, cwd, prompt: '第二轮', sessionId: first.sessionId, allowNativeProfile: native });
		assert.equal(resumed.sessionId, first.sessionId);
		assert.equal(resumed.text, `${prompt} ↪ 第二轮`);
		const fresh = await runBossProvider({ provider, cwd: otherCwd, prompt: '另一个项目', allowNativeProfile: native });
		assert.equal(fresh.text, '另一个项目');
		ids.add(fresh.sessionId);
		await assert.rejects(runBossProvider({ provider, cwd: otherCwd, prompt: 'wrong workspace', sessionId: first.sessionId, allowNativeProfile: native }), { code: 'BOSS_EXIT' });
		const expected = {
			codex: { input: 40, output: 5, cacheRead: 30 },
			claude: { input: 10, output: 5, cacheRead: 30, cacheWrite: 8 },
			dsh: { input: 30, output: 10, cacheRead: 10 },
			zcode: { input: 23, output: 4, cacheRead: 11, cacheWrite: 0 },
		};
		assert.deepEqual(first.usage, expected[provider]);
		const isCodex = provider === 'codex';
		assert.equal(first.usageScope, isCodex ? 'native-session' : undefined);
		assert.equal(resumed.usageScope, first.usageScope);
		assert.deepEqual(resumed.usage, isCodex ? { input: 80, output: 10, cacheRead: 60 } : first.usage);
	}));
	assert.equal(ids.size, 8);
});

test('native profile requires explicit permission before resolving or launching any CLI', async (t) => {
	const { cwd, runBossProvider } = await setup(t, { commandFor: () => assert.fail('resolved without authorization') });
	for (const provider of ['dsh', 'zcode']) {
		await assert.rejects(runBossProvider({ provider, cwd, prompt: 'ordinary' }), { code: 'BOSS_PROFILE_PERMISSION' });
	}
});

test('Codex and Claude native configuration is opt-in and keeps safety switches', async (t) => {
	const { cwd, runBossProvider } = await setup(t);
	await Promise.all(['codex', 'claude'].map(async (provider) => {
		const restricted = await runBossProvider({ provider, cwd, prompt: 'restricted profile' });
		const native = await runBossProvider({ provider, cwd, prompt: 'optional native profile', allowNativeProfile: true });
		assert.notEqual(native.sessionId, restricted.sessionId);
	}));
});

test('rejects unsupported executables, failed turns, malformed output and mismatched resume IDs', async (t) => {
	const { cwd, runBossProvider, getBossProviderAvailability } = await setup(t);
	const call = (prompt, extra) => runBossProvider({ provider: 'codex', cwd, prompt, ...extra });
	assert.equal((await getBossProviderAvailability('unknown')).available, false);
	const shim = createBossProviderRunner({ commandFor: () => ({ file: join(cwd, 'codex.cmd') }) });
	assert.equal((await shim.getBossProviderAvailability('codex')).available, false);
	await assert.rejects(call('exit'), (error) => error.code === 'BOSS_EXIT' && /37/.test(error.message) && !/fixture-sentinel/.test(error.message));
	for (const prompt of ['malformed', 'stdin-no-session']) {
		await assert.rejects(call(prompt), (error) => error.code === 'BOSS_PROTOCOL' && !/fixture-sentinel/.test(error.message));
	}
	const first = await call('first');
	await assert.rejects(call('wrong-session', { sessionId: first.sessionId }), { code: 'BOSS_SESSION' });
	await assert.rejects(call('ignored', { sessionId: '--last' }), { code: 'BOSS_SESSION' });
});

test('enforces stdout and stderr byte ceilings and a wall-clock timeout', async (t) => {
	const { cwd, runBossProvider } = await setup(t, { timeoutMs: 450, maxOutputBytes: 1024 });
	for (const [prompt, code] of [
		['output-limit-stdout', 'BOSS_OUTPUT_LIMIT'], ['output-limit-stderr', 'BOSS_OUTPUT_LIMIT'], ['hang', 'BOSS_TIMEOUT'],
	]) {
		await assert.rejects(runBossProvider({ provider: 'claude', cwd, prompt }), { code });
	}
});

test('cancels before launch and terminates the active CLI and its child process', async (t) => {
	const { cwd, runBossProvider } = await setup(t);
	const preAborted = AbortSignal.abort();
	await assert.rejects(runBossProvider({ provider: 'claude', cwd, prompt: 'ordinary', signal: preAborted }), { code: 'BOSS_CANCELLED' });
	const abort = new AbortController();
	const pending = assert.rejects(runBossProvider({ provider: 'claude', cwd, prompt: 'tree', signal: abort.signal }), { code: 'BOSS_CANCELLED' });
	t.after(() => abort.abort());
	const deadline = Date.now() + 4000;
	let pid;
	while (!pid && Date.now() < deadline) {
		pid = Number(await readFile(join(cwd, 'fixture-child.pid'), 'utf8').catch(() => 0));
		if (!pid) await new Promise((resolve) => setTimeout(resolve, 20));
	}
	assert.ok(pid, 'fixture spawned a descendant');
	assert.doesNotThrow(() => process.kill(pid, 0));
	abort.abort();
	await pending;
	const stopped = async () => {
		try {
			process.kill(pid, 0);
			// A POSIX orphan can remain briefly as a zombie until init reaps it.
			const state = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
			return /\) Z /.test(state);
		} catch (error) {
			return error.code === 'ESRCH';
		}
	};
	const stopDeadline = Date.now() + 3000;
	while (!(await stopped()) && Date.now() < stopDeadline) await new Promise((resolve) => setTimeout(resolve, 20));
	assert.ok(await stopped(), 'provider descendant was terminated');
});
