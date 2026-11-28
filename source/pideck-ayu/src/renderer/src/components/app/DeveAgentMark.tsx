import { brandMarkSrc } from "./brandMark";

/** The desktop mark shares the Windows icon artwork without a canvas animation loop. */
export function DeveAgentMark({ size = 18 }: { size?: number }) {
	return <img src={brandMarkSrc} width={size} height={size} className="shrink-0" alt="" aria-hidden="true" draggable={false} />;
}
