import type { StreamdownProps } from "streamdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";

// These dependencies already belong to Streamdown's installed rendering stack.
// Model output and local Markdown files must not install styles or active DOM.
const DANGEROUS_TAGS = new Set(["style", "script", "iframe", "frame", "frameset", "object", "embed", "foreignobject", "link", "meta", "base", "template", "noscript", "form", "textarea", "select", "option", "button", "marquee", "canvas"]);
const SVG_TAGS = ["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "text", "tspan", "defs", "linearGradient", "radialGradient", "stop", "clipPath", "symbol"];
const SVG_ATTRIBUTES = [
	"viewBox",
	"xmlns",
	"fill",
	"stroke",
	"strokeWidth",
	"strokeLinecap",
	"strokeLinejoin",
	"strokeDasharray",
	"strokeOpacity",
	"fillOpacity",
	"fillRule",
	"clipRule",
	"clipPath",
	"opacity",
	"transform",
	"d",
	"cx",
	"cy",
	"r",
	"rx",
	"ry",
	"x",
	"y",
	"x1",
	"x2",
	"y1",
	"y2",
	"points",
	"dx",
	"dy",
	"offset",
	"stopColor",
	"stopOpacity",
	"gradientUnits",
	"gradientTransform",
	"textAnchor",
	"dominantBaseline",
	"fontSize",
	"fontFamily",
	"fontWeight",
	"preserveAspectRatio",
	"id",
];
const WINDOWS_PATH = /^\/?[a-z]:(?:[\\/]|%5c|%2f)/i;
const CLOBBER_PREFIX = defaultSchema.clobberPrefix ?? "user-content-";

/** GitHub's allowlist plus passive SVG geometry and existing local-file links. */
export const MARKDOWN_SANITIZE_SCHEMA = {
	...defaultSchema,
	tagNames: [...(defaultSchema.tagNames ?? []), ...SVG_TAGS],
	protocols: {
		...defaultSchema.protocols,
		href: [...(defaultSchema.protocols?.href ?? []), "file"],
		src: [...(defaultSchema.protocols?.src ?? []), "file"],
	},
	attributes: {
		...defaultSchema.attributes,
		...Object.fromEntries(SVG_TAGS.map((tag) => [tag, SVG_ATTRIBUTES])),
		code: [...(defaultSchema.attributes?.code ?? []), "metastring"],
	},
};

type HtmlNode = { type: string; tagName?: string; properties?: Record<string, unknown>; children?: HtmlNode[] };

/** Drop active subtrees; normalize only confirmed drive paths before scheme filtering. */
export function prepareUntrustedHtml(parent: HtmlNode): void {
	if (!parent.children) return;
	parent.children = parent.children.filter((child) => child.type !== "element" || !child.tagName || !DANGEROUS_TAGS.has(child.tagName.toLowerCase()));
	for (const child of parent.children) {
		const properties = child.properties;
		if (properties) {
			for (const key of ["href", "src"]) {
				const value = properties[key];
				if (typeof value === "string" && WINDOWS_PATH.test(value)) properties[key] = `file://${value.replace(/^\//, "")}`;
			}
			// SVG paint servers may reference this document, never external resources.
			// Keep references aligned with sanitize's DOM-clobber-safe id prefix.
			for (const key of ["fill", "stroke", "clipPath"]) {
				const value = properties[key];
				if (typeof value !== "string") continue;
				if (/[\\\u0000-\u001f]/.test(value)) {
					delete properties[key];
					continue;
				}
				if (!/url\s*\(/i.test(value)) continue;
				const local = /^url\(#([\w:.-]+)\)$/.exec(value);
				if (local) properties[key] = `url(#${CLOBBER_PREFIX}${local[1]})`;
				else delete properties[key];
			}
		}
		prepareUntrustedHtml(child);
	}
}

function rehypePrepareUntrustedHtml() {
	return (tree: HtmlNode): void => prepareUntrustedHtml(tree);
}

/** Keep a stable reference: parse HTML, prune active trees, then apply the allowlist. */
export const UNTRUSTED_MARKDOWN_REHYPE_PLUGINS: NonNullable<StreamdownProps["rehypePlugins"]> = [rehypeRaw, rehypePrepareUntrustedHtml, [rehypeSanitize, MARKDOWN_SANITIZE_SCHEMA]];
