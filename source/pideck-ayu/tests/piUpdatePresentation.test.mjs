import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTsCommonJs } from './helpers/loadTsCommonJs.mjs';

function view(result, { info = {}, api, releaseError = null, onError = () => {} } = {}) {
  const { UpdatesTab } = loadTsCommonJs('src/renderer/src/components/app/settings/UpdatesTab.tsx', { stubs: {
    react: { useState: () => [releaseError, onError] },
    '../../../desktopApi': { desktopApi: api ?? { files: { openFileManager: () => { throw new Error('Presentation must not open files'); } } } },
    jotai: { useAtomValue: () => null },
    '../../../atoms/update-atoms': { updateStatusAtom: {} },
    '../../../i18n': { t: key => key },
    '../../ui-shadcn/button': { Button: 'button' },
    './SettingsStorageTab': { SettingsSection: 'section' },
    './AppUpdateCard': { AppUpdateCard: 'article' },
    './ResourceUpdatesPanel': { ResourceUpdatesPanel: 'resources' },
    './SettingRows': { SettingSwitchRow: 'label' },
    './UpdateSourceSetting': { UpdateSourceSetting: 'label' },
  } });
  const tree = UpdatesTab({ draft: {}, appInfo: { version: '1.0.6', managedDistribution: true, ...info }, piStatus: { installed: true }, piUpdateResult: result });
  const nodes = [];
  const walk = value => { if (Array.isArray(value)) value.forEach(walk); else if (value?.props) { nodes.push(value); walk(value.props.children); } };
  walk(tree);
  return nodes;
}

test('managed release browsing and local history are independent of the upstream installer', async () => {
  const info = { releasesUrl: 'https://github.com/deveuper/Tianqi/releases', localReleaseDirectory: 'D:/SampleDesktop/releases' };
  const calls = [];
  const api = { app: { openExternal: async (...args) => calls.push(args) }, files: { openFileManager: async (...args) => calls.push(args) } };
  const nodes = view(null, { info, api });
  assert.equal(nodes.some(n => n.type === 'article'), false);
  assert.equal(calls.length, 0);
  await nodes.find(n => n.props.children === 'settings.managedShellReleases').props.onClick();
  await nodes.find(n => n.props.children === 'settings.localReleaseHistory').props.onClick();
  assert.deepEqual(calls, [[info.releasesUrl, true], [info.localReleaseDirectory]]);
  const upstream = view(null, { info: { managedDistribution: false, releasesUrl: 'https://github.com/ayuayue/PiDeck/releases' } });
  assert.equal(upstream.some(n => n.props.children === 'settings.managedShellReleases'), false);
  assert.equal(upstream.find(n => n.type === 'article').props.releasesUrl, 'https://github.com/ayuayue/PiDeck/releases');
});

test('release browsing works without local notes and distinguishes a failed browser launch', async () => {
  const info = { releasesUrl: 'https://github.com/deveuper/Tianqi/releases' };
  let releaseError = null;
  const api = { app: { openExternal: async () => { throw new Error('unavailable'); } } };
  const nodes = view(null, { info, api, onError: value => { releaseError = value; } });
  assert.equal(nodes.some(n => n.props.children === 'settings.localReleaseHistory'), false);
  await nodes.find(n => n.props.children === 'settings.managedShellReleases').props.onClick();
  const alert = view(null, { info, releaseError }).find(n => n.props.role === 'alert');
  assert.equal(alert?.props.children, 'settings.managedShellReleasesError');
});

test('a missing local release directory shows its own error and leaves GitHub available', async () => {
  const info = { releasesUrl: 'https://github.com/deveuper/Tianqi/releases', localReleaseDirectory: 'D:/SampleDesktop/releases' };
  let releaseError = null;
  const api = { files: { openFileManager: async () => { throw new Error('missing'); } } };
  const nodes = view(null, { info, api, onError: value => { releaseError = value; } });
  await nodes.find(n => n.props.children === 'settings.localReleaseHistory').props.onClick();
  const next = view(null, { info, releaseError });
  assert.equal(next.find(n => n.props.role === 'alert')?.props.children, 'settings.localReleaseHistoryError');
  assert.ok(next.some(n => n.props.children === 'settings.managedShellReleases'));
});

test('initial app info placeholder does not start checks in upstream mode', () => {
  const nodes = view(null, { info: { version: '-', releasesUrl: '', managedDistribution: false } });
  assert.equal(nodes.some(n => n.type === 'article' || n.type === 'resources'), false);
  assert.ok(nodes.some(n => n.props.children === 'settings.checkPiUpdate'));
});

test('successful update displays a short success status without exposing commands or logs', () => {
  const nodes = view({ updated: true, command: 'npm secret-command', output: 'verbose install log' });
  assert.ok(nodes.some(n => n.props.role === 'status' && n.props.children === 'settings.piUpdateDone'));
  assert.ok(nodes.every(n => n.type !== 'pre'));
  assert.doesNotMatch(JSON.stringify(nodes), /secret-command|verbose install log/);
});

test('failed update never displays the already-up-to-date notice', () => {
  const nodes = view({ updated: false, failed: true, command: 'Pi', output: 'failed install log' });
  assert.ok(nodes.some(n => n.props.role === 'alert' && n.props.children === 'settings.piUpdateFailedBrief'));
  assert.ok(nodes.every(n => n.props.children !== 'settings.piUpdateChecked'));
});
