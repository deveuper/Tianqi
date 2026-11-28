import type { ImageContent } from "../../../shared/types";
import { parseRichInputChips } from "../components/session/composer/chips";

/** Renderer-only identity; cleanComposerImages removes it before any Pi/image API call. */
export type ComposerImageAttachment = ImageContent & { composerReference?: { id: string; number: number } };
export const COMPOSER_IMAGE_TOKEN_RE = /#img-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?![a-f0-9-])/g;

export function composerImageNumber(image: ComposerImageAttachment, index: number): number {
	return image.composerReference?.number ?? index + 1;
}

export function composerImageNumberLabel(number: number): string {
	if (number >= 1 && number <= 20) return String.fromCodePoint(0x2460 + number - 1);
	if (number >= 21 && number <= 35) return String.fromCodePoint(0x3251 + number - 21);
	if (number >= 36 && number <= 50) return String.fromCodePoint(0x32b1 + number - 36);
	return `〔${number}〕`;
}

export function composerImageToken(image: ComposerImageAttachment): string {
	return image.composerReference ? `#img-${image.composerReference.id}` : "";
}

export function composerImageReferenceLabels(images: readonly ComposerImageAttachment[]): Map<string, string> {
	return new Map(images.flatMap((image) => image.composerReference ? [[image.composerReference.id, composerImageNumberLabel(image.composerReference.number)]] : []));
}

export function renderComposerImageReferences(text: string, images: readonly ComposerImageAttachment[]): string {
	const labels = composerImageReferenceLabels(images);
	return text.replace(COMPOSER_IMAGE_TOKEN_RE, (token, id: string) => labels.get(id) ?? token);
}

export function removeComposerImageTokens(text: string, images: readonly ComposerImageAttachment[]): string {
	const ids = new Set(images.flatMap((image) => image.composerReference ? [image.composerReference.id] : []));
	return text.replace(COMPOSER_IMAGE_TOKEN_RE, (token, id: string) => ids.has(id) ? "" : token);
}

/** The stable displayed number is independent of provider attachment order (including reorder/delete). */
export function withComposerImageLegend(text: string, images: readonly ComposerImageAttachment[], numbered: boolean): string {
	if (!images.length || (!numbered && !images.some((image) => composerImageToken(image) && text.includes(composerImageToken(image))))) return renderComposerImageReferences(text, images);
	const legend = images.map((image, index) => `Attachment ${index + 1} = Image #${composerImageNumber(image, index)} (${composerImageNumberLabel(composerImageNumber(image, index))})`).join("\n");
	return `${renderComposerImageReferences(text, images)}\n\n[Attached image mapping]\n${legend}`;
}

export function cleanComposerImages(images: readonly ComposerImageAttachment[]): ImageContent[] {
	return images.map((image) => {
		if (!image.composerReference) return image;
		const { composerReference: _reference, ...content } = image;
		return content;
	});
}

/** Change only parsed file references, never a matching ordinary filename in the user's prose. */
export function replaceComposerFileReference(text: string, raw: string, replacement: string): string {
	const matches = parseRichInputChips(text).filter((chip) => chip.kind === "file" && chip.raw === raw);
	let result = text;
	for (const chip of matches.reverse()) result = result.slice(0, chip.start) + replacement + result.slice(chip.end);
	return result;
}
