import { readFile } from 'node:fs/promises';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

type PiSessionIdentity = { id: string; file: string | undefined };
type ProcessSessionBinding = { initialized: boolean; identity: PiSessionIdentity | null; invalidated: boolean; revoked: boolean };
const bindingsKey: unique symbol = Symbol.for('piagent.computer-use.desktop-session-bindings.v1');

/** Retain the original engine identity across extension reloads in the same Pi process. */
export function getComputerUseProcessBinding(snapshotPath: string, sessionId: string): ProcessSessionBinding {
  const host: typeof globalThis & { [bindingsKey]?: Map<string, ProcessSessionBinding> } = globalThis;
  const bindings = host[bindingsKey] ??= new Map();
  const key = JSON.stringify([snapshotPath, sessionId]);
  let binding = bindings.get(key);
  if (!binding) {
    binding = { initialized: false, identity: null, invalidated: false, revoked: false };
    bindings.set(key, binding);
  }
  return binding;
}

/** The catalog env key and Pi's engine identity are different; never substitute one. */
export function readComputerUseSessionIdentity(ctx: ExtensionContext): PiSessionIdentity | null {
  try {
    const id = ctx.sessionManager.getSessionId();
    const file = ctx.sessionManager.getSessionFile();
    return typeof id === 'string' && id.trim() && (file === undefined || typeof file === 'string') ? { id, file } : null;
  } catch { return null; }
}

export function isSameComputerUseSession(a: PiSessionIdentity | null, b: PiSessionIdentity | null): boolean {
  return a === null || b === null ? a === b : a.id === b.id && a.file === b.file;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every((entry: unknown) => typeof entry === 'string');
}

/** Reject incomplete levels instead of interpreting a bare id as full access. */
function isLevel(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value.id === 'string' && isRecord(value.toolActions) &&
    Object.values(value.toolActions).every((action) => action === 'allow' || action === 'ask' || action === 'deny') &&
    isStringList(value.denyBashPatterns) && isStringList(value.customAllowDirs) && isStringList(value.denyDirs) &&
    (value.pathPolicy === 'unrestricted' || value.pathPolicy === 'workspace' || value.pathPolicy === 'custom') &&
    typeof value.protectSensitivePaths === 'boolean' && (value.defaultAction === 'allow' || value.defaultAction === 'ask' || value.defaultAction === 'deny');
}

/** Only the desktop-owned snapshot can grant auto-approval, never a prompt/tool argument. */
export async function isComputerUseAutoApproved(snapshotPath: string, sessionId: string): Promise<boolean> {
  if (!snapshotPath || !sessionId.trim()) return false;
  try {
    const snapshot: unknown = JSON.parse(await readFile(snapshotPath, 'utf8'));
    if (!isRecord(snapshot) || snapshot.schemaVersion !== 1 || typeof snapshot.enabled !== 'boolean' || snapshot.computerUseAutoApprove !== true || typeof snapshot.defaultLevelId !== 'string' || !Array.isArray(snapshot.levels) || !isRecord(snapshot.sessionLevels)) return false;
    if (!snapshot.levels.every(isLevel) || !Object.values(snapshot.sessionLevels).every((levelId) => typeof levelId === 'string')) return false;
    // Invalid overrides must not silently fall back to a less restrictive default.
    const override = Object.hasOwn(snapshot.sessionLevels, sessionId) ? snapshot.sessionLevels[sessionId] : undefined;
    const levelId = override === undefined ? snapshot.defaultLevelId : override;
    if (typeof levelId !== 'string' || !levelId) return false;
    const matches = snapshot.levels.filter((level: unknown) => isLevel(level) && level.id === levelId);
    if (matches.length !== 1) return false;
    return snapshot.enabled === false || levelId === 'off';
  } catch {
    // No cached grant: failed reads, schema changes and malformed JSON require consent.
    return false;
  }
}
