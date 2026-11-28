import { t } from "../../i18n";
import { brandMarkSrc } from "./brandMark";

/** 错误页、空态与系统图标共用自己的正式标识。 */
export function LogoMark({ size = 32 }: { size?: number } = {}) {
	return (
		<div className="logo-mark shrink-0 overflow-hidden rounded-md" style={{ width: size, height: size }} aria-label={t("app.logoLabel")}>
			<img src={brandMarkSrc} width={size} height={size} alt="" aria-hidden="true" draggable={false} />
		</div>
	);
}
