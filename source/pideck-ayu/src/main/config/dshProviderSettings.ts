import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_SCHEMA, Type, load } from "js-yaml";
import type { ProviderMigrationProfile } from "../../shared/types/providerMigration";
import { loadYamlObject } from "./providerMigration";

const expression = Symbol("dsh-expression");
const patchSchema = DEFAULT_SCHEMA.extend([new Type("tag:yaml.org,2002:js", { kind: "scalar", construct: () => expression })]);
const namespaces = ["llm-pi-ai", "llm-deepseek"] as const;

function hasExpression(value: unknown, seen = new Set<object>()): boolean {
	if (value === expression) return true;
	if (!value || typeof value !== "object" || seen.has(value)) return false;
	seen.add(value);
	return Object.values(value).some((item) => hasExpression(item, seen));
}

async function readOptional(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw new Error(`Unable to read DSH provider configuration: ${path}`);
	}
}

/** Read only literal provider overrides. Never import plugins or evaluate !!js. */
export async function readDshProviderSettings(homeDir: string, profile: ProviderMigrationProfile = "desktop"): Promise<{ parsed: unknown; sourcePath: string; profile: ProviderMigrationProfile; disabledNamespaces: string[] }> {
	if (profile !== "desktop" && profile !== "web") throw new Error("invalid DSH profile");
	const paths = [join(homeDir, "profiles", profile, "cordis.patch.yml"), join(homeDir, "cordis.patch.yml")];
	const files = await Promise.all(paths.map(readOptional));
	if (files.every((text) => text === undefined)) {
		const sourcePath = join(homeDir, "settings.yaml");
		return { parsed: loadYamlObject((await readOptional(sourcePath)) ?? ""), sourcePath, profile, disabledNamespaces: [] };
	}
	const states = new Map<string, { config: unknown; disabled: boolean }>();
	const applyRows = (rows: unknown, depth = 0): void => {
		if (!Array.isArray(rows) || depth > 16) throw new Error("Invalid DSH provider patch; expected literal entry rows");
		for (const item of rows) {
			if (!item || typeof item !== "object" || Array.isArray(item)) continue;
			const row = item as Record<string, unknown>;
			if (row.insert !== undefined) applyRows(row.insert, depth + 1);
			if (!namespaces.includes(row.id as (typeof namespaces)[number])) continue;
			if (hasExpression(row)) throw new Error("DSH provider expressions cannot be imported; use literal provider settings");
			const id = row.id as string;
			if (row.name !== undefined && row.name !== `@deepseek-ai/dsh-${id}`) throw new Error("Unsupported DSH provider module assertion");
			if (row.disabled !== undefined && row.disabled !== null && typeof row.disabled !== "boolean") throw new Error("Invalid DSH provider disabled flag");
			const current = states.get(id) ?? { config: {}, disabled: false };
			if (row.config !== undefined) {
				if (!row.config || typeof row.config !== "object" || Array.isArray(row.config)) throw new Error("Invalid DSH provider config");
				current.config = row.config;
			}
			if (row.disabled !== undefined) current.disabled = row.disabled === true;
			states.set(id, current);
		}
	};
	for (const text of files) {
		if (text === undefined) continue;
		let rows: unknown;
		try {
			rows = load(text, { schema: patchSchema });
		} catch {
			// Parser errors can quote credential-like literals; never return them.
			throw new Error("Invalid DSH provider patch YAML");
		}
		applyRows(rows);
	}
	const parsed: Record<string, unknown> = {};
	const disabledNamespaces: string[] = [];
	for (const [id, state] of states) {
		if (state.disabled) disabledNamespaces.push(id);
		else parsed[id] = state.config;
	}
	return { parsed, profile, disabledNamespaces, sourcePath: paths.filter((_, index) => files[index] !== undefined).join(" + ") };
}
