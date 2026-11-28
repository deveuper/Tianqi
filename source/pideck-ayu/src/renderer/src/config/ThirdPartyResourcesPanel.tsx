import { ExternalLink } from "lucide-react";
import { Button } from "../components/ui-shadcn/button";
import { ResourceImportDialog } from "./ResourceImportDialog";
import { ecosystemCopy } from "../i18n/ecosystemCopy";
import { desktopApi } from "../desktopApi";

export function ThirdPartyResourcesPanel(props: { sourceProjectId?: string; fixedProjectId?: string; projects: Array<{ id: string; name: string; kind?: string }>; onImported: () => void }) {
	const copy = ecosystemCopy();
	const sources = [
		{ name: copy.skillsSh, hint: copy.skillsShHint, url: "https://skills.sh/", common: true },
		{ name: copy.skillHub, hint: copy.skillHubHint, url: "https://www.skillhub.club/", common: false },
		{ name: copy.claude, hint: copy.claudeHint, url: "https://github.com/anthropics/claude-plugins-official", common: false },
		{ name: copy.mcp, hint: copy.mcpHint, url: "https://registry.modelcontextprotocol.io/", common: true },
		{ name: copy.dsh, hint: copy.dshHint, url: "https://github.com/deepseek-ai/deepseek-harness", common: false },
	];
	return (
		<section className="space-y-3" data-testid="third-party-resources">
			<div className="rounded-md border border-border-subtle p-3">
				<h3 className="text-sm font-semibold">{copy.communityTitle}</h3>
				<p className="mt-1 text-caption text-muted-foreground">{copy.importHint}</p>
				<div className="mt-3 flex flex-wrap gap-2">
					<ResourceImportDialog kind="skill" sourceProjectId={props.sourceProjectId} fixedProjectId={props.fixedProjectId} projects={props.projects} triggerLabel={copy.importSkills} onImported={props.onImported} />
					<ResourceImportDialog kind="mcp" sourceProjectId={props.sourceProjectId} projects={props.projects} triggerLabel={copy.importMcp} />
				</div>
			</div>
			<div className="grid gap-3 min-[1050px]:grid-cols-2">
				{sources.map((source) => (
					<article key={source.url} className="flex flex-col items-start gap-2 rounded-md border border-border-subtle p-3">
						<h4 className="text-control font-semibold">{source.name}</h4>
						<span className="rounded bg-bg-muted px-2 py-1 text-micro text-muted-foreground">{source.common ? copy.commonFormat : copy.configure}</span>
						<p className="flex-1 text-caption text-muted-foreground">{source.hint}</p>
						<Button variant="outline" size="sm" onClick={() => void desktopApi.app.openExternal(source.url, true)}>
							<ExternalLink size={14} />
							{copy.browse}
						</Button>
					</article>
				))}
			</div>
			<p className="text-caption text-muted-foreground">{copy.customHint}</p>
		</section>
	);
}
