import { useState } from "react";
import { Globe, Package, Sparkles } from "lucide-react";
import type { PiExtensionSummary } from "../../../shared/types";
import { ContentTabs } from "./ContentTabs";
import { ExtensionStoreTab } from "./ExtensionStoreTab";
import { SkillHubStorePanel } from "./SkillHubStorePanel";
import { ThirdPartyResourcesPanel } from "./ThirdPartyResourcesPanel";
import { ecosystemCopy } from "../i18n/ecosystemCopy";

/** One Pi package catalog; third-party resource import reuses the existing scoped scanner. */
export function ResourceCatalogTab(props: { installedExtensions: PiExtensionSummary[]; projectId?: string; sourceProjectId?: string; projects?: Array<{ id: string; name: string; kind?: string }>; onInstalled: () => void }) {
	const copy = ecosystemCopy();
	const [source, setSource] = useState("pi");
	return (
		<div className="space-y-3" data-testid="resource-catalog">
			<ContentTabs
				compact
				fill={false}
				value={source}
				onValueChange={setSource}
				items={[
					{ value: "pi", label: copy.catalog, icon: <Package size={14} /> },
					{ value: "skills", label: copy.skillsDirectory, icon: <Sparkles size={14} /> },
					{ value: "community", label: copy.thirdParty, icon: <Globe size={14} /> },
				]}
			/>
			{source === "pi" ? (
				<>
					<p className="text-caption text-muted-foreground">{copy.formatHint}</p>
					<ExtensionStoreTab installedExtensions={props.installedExtensions} projectId={props.projectId} onInstalled={props.onInstalled} />
					<p className="text-caption text-muted-foreground">{copy.installedHint}</p>
				</>
			) : source === "skills" ? (
				<SkillHubStorePanel projectId={props.projectId} />
			) : (
				<ThirdPartyResourcesPanel sourceProjectId={props.sourceProjectId} fixedProjectId={props.projectId} projects={props.projects ?? []} onImported={props.onInstalled} />
			)}
		</div>
	);
}
