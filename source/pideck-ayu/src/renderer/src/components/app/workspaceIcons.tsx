import { forwardRef } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";
import paths from "../../assets/workspaceIconPaths.json";

// Phosphor duotone geometry. The adapters share the size, color and ref API used
// by the existing controls, without drawing these filled icons with a stroke.
function workspaceIcon(name: keyof typeof paths, mirror = false): LucideIcon {
	const Icon = forwardRef<SVGSVGElement, LucideProps>(function WorkspaceIcon({ size = 24, color = "currentColor", strokeWidth: _strokeWidth, absoluteStrokeWidth: _absoluteStrokeWidth, ...props }, ref) {
		return (
			<svg ref={ref} width={size} height={size} viewBox="0 0 256 256" fill={color} aria-hidden="true" data-workspace-icon={name} {...props}>
				<g transform={mirror ? "translate(256 0) scale(-1 1)" : undefined}>
					{paths[name].map(([shape, opacity], index) => <path key={index} d={String(shape)} opacity={opacity === 1 ? undefined : opacity} />)}
				</g>
			</svg>
		);
	});
	Icon.displayName = `${name}Icon`;
	return Icon;
}

export const workspaceIcons = {
	...Object.fromEntries((Object.keys(paths) as Array<keyof typeof paths>).map((name) => [name, workspaceIcon(name)])) as Record<keyof typeof paths, LucideIcon>,
	Drawer: workspaceIcon("Sidebar", true),
};
