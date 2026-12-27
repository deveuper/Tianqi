import { useState } from "react";
import { BOSS_GROUP_NAME, BOSS_PARTICIPANT } from "../../../../shared/bossWidgetState";
import type { BossWidgetState } from "../../../../shared/types/boss";
import type { BossComposerRoute } from "../../composerBehavior";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui-shadcn/dialog";
import { Input } from "../ui-shadcn/input";

const recipients = { codex: "Codex", claude: "Claude Code", dsh: "DeepSeek Harness", zcode: "Z Code", moa: "MoA" };
const pinKey = "tianqi.boss.pinnedProvider";
const presets = ["review", "speed", "plugins"] as const;

function pinnedProvider() {
	try {
		const id = localStorage.getItem(pinKey);
		return id && Object.hasOwn(recipients, id) ? id : "";
	} catch {
		return "";
	}
}

const selectClass = "h-9 min-w-0 rounded-md border bg-background px-2 text-foreground";
const formatCount = new Intl.NumberFormat("en-US");

function BossUsageTable({ snapshot }: { snapshot: BossWidgetState }) {
	const size = snapshot.bytes < 1024 ? snapshot.bytes + " B" : (snapshot.bytes / 1024).toFixed(1) + " KiB";
	return (
		<details className="min-w-0 rounded-lg border bg-muted/20 text-xs" data-testid="boss-usage">
			<summary className="cursor-pointer px-3 py-2">
				<span className="font-medium">{t("boss.usage")}</span>
				<span className="ml-3 text-muted-foreground">{t("boss.storage")} · {size}</span>
			</summary>
			<div className="max-h-52 overflow-auto border-t">
				<table className="w-full text-right tabular-nums">
					<thead className="sticky top-0 bg-background text-muted-foreground">
						<tr>
							<th className="px-3 py-2 text-left font-medium">{t("boss.agent")}</th>
							{(["boss.input", "boss.output", "boss.cacheRead", "boss.cacheWrite"] as const).map((key) => (
								<th key={key} className="whitespace-nowrap px-2 font-medium">{t(key)}</th>
							))}
						</tr>
					</thead>
					<tbody>
						{snapshot.groups.map(({ name, usage, usageScope }) => (
							<tr key={name} className="border-t">
								<th className="min-w-24 max-w-44 break-all px-3 py-2 text-left font-medium" scope="row">
									{name}
									<span className="block break-normal text-[11px] font-normal text-muted-foreground">
										{t(usageScope === "native-session" ? "boss.nativeSession" : usageScope === "turn" ? "boss.lastTurn" : "boss.unreported")}
									</span>
								</th>
								{(["input", "output", "cacheRead", "cacheWrite"] as const).map((key) => {
									const value = usage?.[key];
									return <td key={key} className="px-2">{value === undefined ? "—" : formatCount.format(value)}</td>;
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<p className="border-t px-3 py-2 leading-5 text-muted-foreground">{t("boss.usageNote")}</p>
		</details>
	);
}

/** Prepare a handoff in the existing draft. Pi owns authorization, execution and status. */
export function BossHandoffDialog(props: { snapshot?: BossWidgetState; canSend: boolean; onCancel?: () => void; onCommand: (command: string) => void; onPrepare: (route: BossComposerRoute) => void; onClose: () => void }) {
	const [pin, setPin] = useState(pinnedProvider);
	const [target, setTarget] = useState(pin || "codex");
	const [preset, setPreset] = useState<(typeof presets)[number] | null>(null);
	const [groupNames, setGroupNames] = useState<Record<string, string>>({});
	const group = groupNames[target] ?? "";
	const setGroup = (name: string) => setGroupNames((previous) => ({ ...previous, [target]: name }));
	const [source, setSource] = useState("");
	const from = source.trim();
	const namedGroup = target === "moa" ? "" : group.trim();
	const resultGroups = props.snapshot?.groups ?? [];
	const recipientGroups = resultGroups.filter((result) => result.name.startsWith(`${target}/`));
	const completeSources = resultGroups.filter((result) => !result.excerpt);
	const isExcerpt = resultGroups.some((result) => result.name === from && result.excerpt);
	const validGroup = !namedGroup || BOSS_GROUP_NAME.test(namedGroup);
	const validSource = !isExcerpt && (target === "moa" ? BOSS_PARTICIPANT.test(from) : !from || from === "moa" || BOSS_PARTICIPANT.test(from));
	const groupValue = `${target}/${namedGroup}`;
	const authorized = props.snapshot?.nativeProfiles?.some((provider) => provider === target);
	const send = (command: string) => {
		props.onClose();
		props.onCommand(command);
	};
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) props.onClose();
			}}
		>
			<DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl" data-testid="boss-handoff">
				<DialogHeader>
					<DialogTitle>{t("boss.title")}</DialogTitle>
					<DialogDescription>{t("boss.description")}</DialogDescription>
				</DialogHeader>
				<div className="flex flex-wrap items-center gap-2">
					{props.snapshot && <span className="mr-auto text-xs text-muted-foreground">{t(props.snapshot.enabled ? "boss.enabled" : "boss.disabled")}</span>}
					{(["on", "status", "off"] as const)
						.filter((action) => action !== (props.snapshot?.enabled === true ? "on" : props.snapshot ? "off" : undefined))
						.map((action) => (
							<Button key={action} size="sm" variant="outline" disabled={!props.canSend} onClick={() => send(`/boss ${action}`)}>
								{t(`boss.${action}`)}
							</Button>
						))}
					{props.onCancel && (
						<Button size="sm" variant="outline" onClick={props.onCancel}>
							{t("boss.cancel")}
						</Button>
					)}
				</div>
				{props.snapshot && resultGroups.length > 0 && <BossUsageTable snapshot={props.snapshot} />}
				<div className="flex items-end gap-2">
				<label className="grid min-w-0 flex-1 gap-1 text-sm">
					{t("boss.recipient")}
					<select
						className={selectClass}
						value={target}
						onChange={(event) => {
							setTarget(event.target.value);
							if (event.target.value === "moa" && from === "moa") setSource("");
						}}
					>
						{Object.entries(recipients).sort(([a], [b]) => Number(b === pin) - Number(a === pin)).map(([key, label]) => (
							<option key={key} value={key}>
								{label}
							</option>
						))}
					</select>
				</label>
				<Button type="button" variant="outline" aria-pressed={pin === target} onClick={() => {
					const next = pin === target ? "" : target;
					setPin(next);
					try {
						if (next) localStorage.setItem(pinKey, next);
						else localStorage.removeItem(pinKey);
					} catch { /* Keep this choice for the open dialog. */ }
				}}>
					{t(pin === target ? "boss.unpin" : "boss.pin")}
				</Button>
				</div>
				{recipientGroups.length > 0 && (
					<label className="grid gap-1 text-sm">
						{t("boss.knownGroups")}
						<select className={selectClass} value={recipientGroups.some((result) => result.name === groupValue) ? groupValue : ""} onChange={(event) => setGroup(event.target.value.split("/")[1] ?? "")}>
							<option value="">{t("boss.pickGroup")}</option>
							{recipientGroups.map((result) => (
								<option key={result.name} value={result.name}>
									{result.name.slice(target.length + 1)} · {t(result.resumable ? "boss.resumable" : "boss.newThread")}
								</option>
							))}
						</select>
					</label>
				)}
				{target !== "moa" && (
					<label className="grid gap-1 text-sm">
						{t("boss.group")}
						<Input placeholder="design" value={group} aria-invalid={!validGroup} onChange={(event) => setGroup(event.target.value)} />
					</label>
				)}
				{(target !== "moa" || completeSources.length > 0) && (
					<label className="grid gap-1 text-sm">
						{t("boss.knownSources")}
						<select className={selectClass} value={from === "moa" || completeSources.some((result) => result.name === from) ? from : ""} onChange={(event) => setSource(event.target.value)}>
							<option value="">{t("boss.pickSource")}</option>
							{target !== "moa" && <option value="moa">{t("boss.moaLatest")}</option>}
							{completeSources.map((result) => (
								<option key={result.name} value={result.name}>
									{result.name}
								</option>
							))}
						</select>
					</label>
				)}
				<label className="grid gap-1 text-sm">
					{t(target === "moa" ? "boss.sourceRequired" : "boss.source")}
					<Input placeholder={target === "moa" ? "codex/design" : t("boss.exampleSource")} value={source} aria-invalid={Boolean(from) && !validSource} onChange={(event) => setSource(event.target.value)} />
				</label>
				{!validGroup && (
					<p role="alert" className="text-xs text-destructive">
						{t("boss.groupFormat")}
					</p>
				)}
				{from && !validSource && (
					<p role="alert" className="text-xs text-destructive">
						{t(isExcerpt ? "boss.excerptSource" : "boss.sourceFormat")}
					</p>
				)}
				{target !== "moa" && (
					<details className="text-xs text-muted-foreground" key={target}>
						<summary className="cursor-pointer">{t(authorized ? "boss.profileAuthorized" : target === "dsh" || target === "zcode" ? "boss.profileRequired" : "boss.profileOptional")}</summary>
						<p className="mt-2">{t("boss.native")}</p>
						<div className="mt-2 flex gap-2">
							<Button size="sm" variant="outline" disabled={!props.canSend} onClick={() => send(`/boss allow ${target}`)}>
								{t("boss.allow")}
							</Button>
							<Button size="sm" variant="ghost" disabled={!props.canSend} onClick={() => send(`/boss revoke ${target}`)}>
								{t("boss.revoke")}
							</Button>
						</div>
					</details>
				)}
				<div className="grid gap-2">
					<div className="flex flex-wrap items-center gap-2">
						<span className="text-xs text-muted-foreground">{t("boss.notes")}</span>
						{presets.map((key) => (
							<Button key={key} type="button" size="sm" variant={preset === key ? "default" : "outline"} aria-pressed={preset === key} onClick={() => setPreset(preset === key ? null : key)}>
								{t(`boss.label.${key}`)}
							</Button>
						))}
					</div>
					{preset && <p className="text-xs leading-relaxed text-muted-foreground">{t(`boss.note.${preset}`)}</p>}
				</div>
				<DialogFooter>
					<Button
						disabled={!validGroup || !validSource}
						onClick={() => {
							props.onClose();
							props.onPrepare({ ...(preset ? { instruction: t(`boss.note.${preset}`) } : {}), target: namedGroup ? `${target}/${namedGroup}` : target, ...(from ? { from } : {}) });
						}}
					>
						{t("boss.prepare")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
