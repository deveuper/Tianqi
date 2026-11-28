export function npmTrackingSpec(source: string): string | undefined {
	// Pi treats an exact version as pinned. Let Pi handle ranges and tags
	// individually until the desktop can match their version-selection rules.
	const match = /^npm:((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@latest)?$/.exec(source);
	return match?.[1];
}

export function githubPackageSource(source: string): { owner: string; repo: string; ref?: string } | undefined {
	const match = /^(?:git:)?(?:https:\/\/)?github\.com\/([\w-]+)\/([\w.-]+?)(?:\.git)?(?:(?:@|#)([\w./-]+))?$/.exec(source);
	if (!match || !/^(?:git:|https:\/\/)/.test(source)) return undefined;
	const [, owner, repo, ref] = match;
	if (repo === "." || repo === ".." || ref?.split("/").some((part) => !part || part === "." || part === "..")) return undefined;
	return { owner, repo, ref };
}

export function gitPackageTrackingRef(configuredRef: string | undefined, upstream: string): string | undefined {
	if (configuredRef) return configuredRef;
	const match = /^refs\/remotes\/origin\/(.+)$/.exec(upstream.trim());
	return match?.[1] === "HEAD" ? undefined : match?.[1];
}
