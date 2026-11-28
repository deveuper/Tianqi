import { LoaderCircle } from "lucide-react";
import { t } from "../i18n";
import type { PiModelProbeResult } from "../../../shared/types/fetchedModel";

export function ModelProbeStatus({ pending, result }: { pending?: boolean; result?: PiModelProbeResult }) {
	if (!pending && !result) return null;
	return <div role="status" aria-live="polite" className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] ${result?.success === false ? "text-destructive" : "text-text-secondary"}`}>
		{pending ? <><LoaderCircle size={12} className="animate-pideck-spin" aria-hidden="true" />{t("config.providerModelTesting")}</> : <>
			<span>{result?.success ? t("config.connectionOk") : result?.error || t("config.connectionFailed")}</span>
			{result?.latencyMs !== undefined && <span>{t("config.testLatency")}: {result.latencyMs < 1000 ? `${result.latencyMs} ms` : `${(result.latencyMs / 1000).toFixed(2)} s`}</span>}
			{result?.firstTokenMs !== undefined && <span>{t("config.providerModelFirstToken")}: {(result.firstTokenMs / 1000).toFixed(2)} s</span>}
			{result?.outputTokensPerSecond !== undefined && <span title={t("config.providerModelThroughputHint")}>{result.outputTokensPerSecond.toFixed(1)} tok/s</span>}
			{result?.tokens?.output !== undefined && <span>{t("config.testOutputTokens", { count: result.tokens.output })}</span>}
		</>}
	</div>;
}
