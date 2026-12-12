export type BossProvider = "codex" | "claude" | "dsh" | "zcode";
export type BossUsage = Partial<Record<"input" | "output" | "cacheRead" | "cacheWrite", number>>;
export type BossWidgetGroup = Readonly<{
	name: string;
	at: number;
	resumable: boolean;
	excerpt: boolean;
	usage?: BossUsage;
	usageScope?: "turn" | "native-session";
}>;
export type BossWidgetActivity = Readonly<{
	id?: string;
	participant: string;
	from?: string;
	startedAt: number;
	phase: "starting" | "running" | "cancelling" | "completed" | "cancelled" | "failed";
	step?: "responding" | "tool";
	tool?: string;
}>;

export type BossWidgetState = Readonly<{
	v: 1;
	enabled: boolean;
	bytes: number;
	groups: readonly BossWidgetGroup[];
	nativeProfiles?: readonly BossProvider[];
	activity?: BossWidgetActivity;
}>;
