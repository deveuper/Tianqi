// Run this file in its own Node process. Use an installed SDK without loading an existing Pi profile.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const engine = process.env.PIAGENT_TEST_ENGINE_ROOT;
assert.ok(engine && path.isAbsolute(engine), 'Specify the installed Pi coding-agent package directory via PIAGENT_TEST_ENGINE_ROOT.');
const profile = mkdtempSync(path.join(tmpdir(), 'tianqi-adapter-'));
const agent = path.join(profile, 'agent');
mkdirSync(agent);
Object.assign(process.env, {
  HOME: profile, USERPROFILE: profile, APPDATA: profile, LOCALAPPDATA: profile,
  PIAGENT_HOME: profile, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1', PI_TELEMETRY: '0',
  PIDECK_SECURITY_CONFIG: '', PIDECK_SESSION_ID: '',
});
const version = JSON.parse(readFileSync(path.join(engine, 'package.json'), 'utf8')).version;

test('Host extension registration and offline discovery with Pi ' + version, async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    assert.equal(target.protocol, 'https:');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.dispatcher, undefined);
    requests.push(target.hostname);
    return Response.json({ objects: [], servers: [], query: { pages: {} } });
  });
  const { loadExtensions } = await import(pathToFileURL(path.join(engine, 'dist/core/extensions/loader.js')).href);
  const inputs = [
    'packages/piagent-discovery/index.ts', 'packages/windows-mcp/computer-use-consent.ts',
    'source/pideck-ayu/resources/optional-extensions/piagent-app-snapshot/index.mjs',
  ];
  const { errors, extensions } = await loadExtensions(inputs.map(name => path.join(root, name)), profile);
  assert.deepEqual(errors, []);
  assert.equal(extensions.length, inputs.length);
  const [discovery, consent, snapshot] = inputs.map(name => extensions.find(e => path.resolve(e.path) === path.join(root, name)));
  assert.ok(consent.handlers.has('session_start') && consent.handlers.has('session_shutdown'));
  assert.ok(snapshot.commands.has('app-snapshot'));
  assert.equal(requests.length, 0);
  for (const tool of ['pi_package_search', 'mcp_registry_search', 'image_search']) {
    const result = await discovery.tools.get(tool).definition.execute('fixture', { query: 'example' });
    assert.deepEqual(JSON.parse(result.content[0].text).results, []);
  }
  assert.deepEqual(requests, ['registry.npmjs.org', 'registry.modelcontextprotocol.io', 'commons.wikimedia.org']);
});

test('Invalid audio fails before loading a recognition model', () => {
  const child = spawnSync(process.execPath, [path.join(root, 'packages/piagent-local-voice/worker.mjs')], {
    cwd: profile, input: '{"audio":"AAAA"}', encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /Local voice recognition failed/);
  assert.equal(child.stdout, '');
});

test('Pure silence is empty and a nonzero PCM sample still reaches the recognizer', () => {
  const worker = path.join(profile, 'worker.mjs');
  copyFileSync(path.join(root, 'packages/piagent-local-voice/worker.mjs'), worker);
  const stub = path.join(profile, 'node_modules/sherpa-onnx-node');
  mkdirSync(stub, { recursive: true });
  writeFileSync(path.join(stub, 'index.js'), `
    exports.OfflineRecognizer = class {
      createStream() { return { acceptWaveform({ samples }) { this.last = samples.at(-1); } }; }
      decode() {}
      getResult(stream) { return { text: 'heard ' + (stream.last * 32768) }; }
    };`);
  const wave = Buffer.alloc(44 + 32000);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22); wave.writeUInt32LE(16000, 24); wave.writeUInt32LE(32000, 28);
  wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(wave.length - 44, 40);
  for (const sample of [0, 1, -1]) {
    wave.writeInt16LE(sample, wave.length - 2);
    const child = spawnSync(process.execPath, [worker], { cwd: profile, windowsHide: true, timeout: 10000,
      input: JSON.stringify({ audio: wave.toString('base64') }), encoding: 'utf8' });
    assert.equal(child.status, 0);
    assert.deepEqual(JSON.parse(child.stdout), { text: sample === 0 ? '' : 'heard ' + sample });
  }
});
