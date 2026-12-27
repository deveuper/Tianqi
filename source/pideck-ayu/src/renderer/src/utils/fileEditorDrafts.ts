import type { ProjectFileAccessScope } from "../../../shared/types";

export function fileEditorDraftKey(path: string, scope?: ProjectFileAccessScope): string {
	return JSON.stringify([path, scope?.projectId, scope?.sessionId, scope?.folderPath]);
}

type DraftSnapshot = {
	content: string;
	savedContent: string;
	saving: boolean;
	error: string | null;
};

export function fileEditorDraftNeedsSave(draft?: DraftSnapshot): boolean {
	return !!draft && (draft.content !== draft.savedContent || draft.error !== null);
}

type Draft = {
	snapshot: DraftSnapshot;
	write: (content: string, saved: string) => Promise<void>;
	timer?: ReturnType<typeof setTimeout>;
	pending?: Promise<boolean>;
	paused?: boolean;
};

/** Retains unsaved edits independently of the active viewer. Clean snapshots are kept only for mounted viewers. */
export class FileEditorDrafts {
	private readonly drafts = new Map<string, Draft>();
	private readonly listeners = new Map<string, Set<() => void>>();

	get(key: string): DraftSnapshot | undefined {
		return this.drafts.get(key)?.snapshot;
	}

	subscribe(key: string, listener: () => void): () => void {
		const listeners = this.listeners.get(key) ?? new Set<() => void>();
		listeners.add(listener);
		this.listeners.set(key, listeners);
		return () => {
			listeners.delete(listener);
			if (listeners.size) return;
			this.listeners.delete(key);
			const draft = this.drafts.get(key);
			if (draft) this.releaseIfClean(key, draft);
		};
	}

	edit(key: string, savedContent: string, content: string, write: Draft["write"]): void {
		const draft = this.drafts.get(key) ?? { snapshot: { content: savedContent, savedContent, saving: false, error: null }, write };
		if (draft.paused) return;
		this.drafts.set(key, draft);
		this.update(key, draft, { content });
		this.schedule(key, draft);
	}

	/** Saves the latest edit after earlier writes finish, including edits made during a write. */
	async save(key: string): Promise<boolean> {
		const draft = this.drafts.get(key);
		if (!draft) return true;
		while (!draft.paused) {
			this.clearTimer(draft);
			if (!draft.pending) {
				if (!fileEditorDraftNeedsSave(draft.snapshot)) return true;
				const { content, savedContent } = draft.snapshot;
				draft.pending = Promise.resolve().then(async () => {
					try {
						await draft.write(content, savedContent);
						this.update(key, draft, { savedContent: content, error: null });
						return true;
					} catch (error) {
						this.update(key, draft, { error: error instanceof Error ? error.message : String(error) });
						return false;
					} finally {
						draft.pending = undefined;
						this.update(key, draft, { saving: false });
						this.releaseIfClean(key, draft);
					}
				});
				this.update(key, draft, { saving: true });
			}
			if (!(await draft.pending)) return false;
		}
		return false;
	}

	async saveAll(): Promise<boolean> {
		return (await Promise.all([...this.drafts.keys()].map((key) => this.save(key)))).every(Boolean);
	}

	pause(key: string): void {
		const draft = this.drafts.get(key);
		if (!draft) return;
		draft.paused = true;
		this.clearTimer(draft);
	}

	resume(key: string, autosave: boolean): void {
		const draft = this.drafts.get(key);
		if (!draft) return;
		draft.paused = false;
		if (autosave) this.schedule(key, draft);
	}

	/** Called only after a complete read, including the user-confirmed replacement of a draft. */
	acceptDisk(key: string): void {
		const draft = this.drafts.get(key);
		if (!draft || draft.pending) return;
		this.clearTimer(draft);
		this.drafts.delete(key);
		this.notify(key);
	}

	private schedule(key: string, draft: Draft): void {
		this.clearTimer(draft);
		if (!this.releaseIfClean(key, draft) && (draft.pending || fileEditorDraftNeedsSave(draft.snapshot))) {
			draft.timer = setTimeout(() => {
				draft.timer = undefined;
				void this.save(key);
			}, 500);
		}
	}

	private clearTimer(draft: Draft): void {
		clearTimeout(draft.timer);
		draft.timer = undefined;
	}

	private releaseIfClean(key: string, draft: Draft): boolean {
		if (this.listeners.has(key) || draft.pending || fileEditorDraftNeedsSave(draft.snapshot)) return false;
		this.clearTimer(draft);
		this.drafts.delete(key);
		return true;
	}

	private update(key: string, draft: Draft, partial: Partial<DraftSnapshot>): void {
		draft.snapshot = { ...draft.snapshot, ...partial };
		this.notify(key);
	}

	private notify(key: string): void {
		for (const listener of this.listeners.get(key) ?? []) listener();
	}
}
