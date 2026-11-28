import { useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import type { AvailableModel } from "../../../../shared/types";
import type { SessionModelFallback } from "../../../../shared/sessionModelFallback";
import { sessionRecordByIdAtomFamily, upsertSessionAtom } from "../../atoms";
import { desktopApi } from "../../desktopApi";
import { getI18nLocale } from "../../i18n";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";
import { Checkbox } from "../ui-shadcn/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui-shadcn/select";

/** The chain contains only explicit selections from the user's configured Pi model catalog. */
export function SessionModelFallbackControl({ sessionId, models }: { sessionId: string; models: AvailableModel[] }) {
	const record = useAtomValue(sessionRecordByIdAtomFamily(sessionId));
	const upsert = useSetAtom(upsertSessionAtom);
	const [busy, setBusy] = useState(false);
	const [adding, setAdding] = useState("");
	const zh = getI18nLocale() === "zh-CN";
	if (!record || (record.backend ?? "pi") !== "pi") return null;
	const config = record.modelFallback ?? { enabled: false, models: [] };
	async function save(next: SessionModelFallback) {
		setBusy(true);
		try {
			upsert(await desktopApi.sessions.updateRecord(sessionId, { modelFallback: next }));
		} catch {
			showNotice(zh ? "备用模型配置保存失败" : "Could not save fallback models", 5000, "warning");
		} finally {
			setBusy(false);
		}
	}
	function move(index: number, offset: number) {
		const next = [...config.models];
		const target = index + offset;
		if (target < 0 || target >= next.length) return;
		[next[index], next[target]] = [next[target], next[index]];
		void save({ ...config, models: next });
	}
	return (
		<details className="border-t border-border/60 px-2.5 py-2 text-caption" data-testid="session-model-fallback">
			<summary className="cursor-pointer">
				{zh ? "当前会话的备用模型" : "Fallback models for this conversation"}
				{config.enabled ? ` (${config.models.length})` : ""}
			</summary>
			<div className="mt-2 space-y-2">
				<label className="flex items-center gap-2">
					<Checkbox aria-label={zh ? "启用当前会话备用模型" : "Enable fallback models for this conversation"} checked={config.enabled} disabled={busy} onCheckedChange={(checked) => void save({ ...config, enabled: checked === true })} />
					{zh ? "最终请求失败后自动切换并继续" : "Automatically switch and continue after a final request failure"}
				</label>
				<p className="text-muted-foreground">{zh ? "按顺序尝试，每个模型最多一次。支持已配置的 API 和本地模型；停止或手动切换会取消本轮备用链。" : "Try each selected API or local model once, in order. Stop or manual model switching cancels this fallback cycle."}</p>
				{config.models.map((model, index) => (
					<div className="flex items-center gap-1" key={JSON.stringify([model.provider, model.modelId])}>
						<span className="min-w-0 flex-1 truncate">
							{index + 1}. {model.provider}/{model.modelName || model.modelId}
						</span>
						<Button variant="ghost" size="icon-xs" aria-label={zh ? "上移备用模型" : "Move fallback up"} disabled={busy || index === 0} onClick={() => move(index, -1)}>
							↑
						</Button>
						<Button variant="ghost" size="icon-xs" aria-label={zh ? "下移备用模型" : "Move fallback down"} disabled={busy || index === config.models.length - 1} onClick={() => move(index, 1)}>
							↓
						</Button>
						<Button variant="ghost" size="icon-xs" aria-label={zh ? "移除备用模型" : "Remove fallback"} disabled={busy} onClick={() => void save({ ...config, models: config.models.filter((_, row) => row !== index) })}>
							×
						</Button>
					</div>
				))}
				<div className="flex gap-2">
					<Select value={adding} disabled={busy || config.models.length >= 8} onValueChange={setAdding}>
						<SelectTrigger className="min-w-0 flex-1" size="sm" aria-label={zh ? "选择备用模型" : "Choose fallback model"}>
							<SelectValue placeholder={zh ? "选择已配置的模型…" : "Choose a configured model…"} />
						</SelectTrigger>
						<SelectContent side="top">
							{models
								.filter((model) => !config.models.some((item) => item.provider === model.provider && item.modelId === model.id))
								.map((model) => (
									<SelectItem key={JSON.stringify([model.provider, model.id])} value={JSON.stringify([model.provider, model.id])}>
										{model.provider}/{model.name || model.id}
									</SelectItem>
								))}
						</SelectContent>
					</Select>
					<Button
						variant="outline"
						size="sm"
						disabled={busy || !adding || config.models.length >= 8}
						onClick={() => {
							const selected = models.find((model) => JSON.stringify([model.provider, model.id]) === adding);
							if (!selected) return;
							void save({ ...config, models: [...config.models, { provider: selected.provider, modelId: selected.id, modelName: selected.name }] });
							setAdding("");
						}}
					>
						{zh ? "添加" : "Add"}
					</Button>
				</div>
			</div>
		</details>
	);
}
