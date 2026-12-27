import type { UIMessage } from "ai";
import type { WebPendingUiRequest } from "./webTypes";

export function questionKey(request?: WebPendingUiRequest) {
	return request ? JSON.stringify([request.sessionId, request.agentId, request.runtimeGeneration, request.requestId]) : "";
}

// The desktop owns history. Only the newly submitted turn belongs on the wire.
export function prepareWebTurn({ id, messages, trigger, messageId, body }: {
	id: string; messages: UIMessage[]; trigger: string; messageId?: string; body?: object;
}) {
	const last = messages.at(-1);
	if (!last || last.role !== "user") throw new Error("Missing user turn");
	return { body: { ...body, id, messages: [last], trigger, messageId: messageId || last.id } };
}

// Order is oldest first. Never trim the open conversation or the durable history.
export function visitHistory(id: string, recent: Set<string>, pages: Record<string, UIMessage[]>, meta: Record<string, unknown>) {
	if (recent.delete(id)) recent.add(id);
	let kept = 0;
	let count = 0;
	for (const key of [...recent].reverse()) {
		if (key === id) continue;
		const size = pages[key]?.length ?? 0;
		if (kept < 3 && count + size <= 300) {
			kept++;
			count += size;
			continue;
		}
		recent.delete(key);
		delete pages[key];
		delete meta[key];
	}
}

export function pollVisible(refresh: () => Promise<void>, period: number, page = typeof document === "undefined" ? undefined : document) {
	let busy = false;
	let disposed = false;
	const tick = async () => {
		if (busy || disposed || page?.hidden) return;
		busy = true;
		try {
			await refresh();
		} finally {
			busy = false;
		}
	};
	let timer: ReturnType<typeof setInterval> | undefined;
	const update = () => {
		if (timer !== undefined) clearInterval(timer);
		timer = undefined;
		if (page?.hidden || disposed) return;
		void tick();
		timer = setInterval(tick, period);
	};
	page?.addEventListener("visibilitychange", update);
	update();
	return () => {
		disposed = true;
		page?.removeEventListener("visibilitychange", update);
		if (timer !== undefined) clearInterval(timer);
	};
}
