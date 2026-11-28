/** Monochrome form of the desktop mark for compact toolbars and turn headers. */
export function DeveAgentGlyph({ className = "size-4" }: { className?: string }) {
	return (
		<svg viewBox="180 220 740 580" className={className} aria-hidden="true" focusable="false">
			<path d="M254 354Q510 258 750 354M385 331 354 670Q349 705 306 711M611 326 611 623Q611 711 697 711" fill="none" stroke="currentColor" strokeWidth="82" strokeLinecap="round" strokeLinejoin="round" />
			<path d="m751 564 93 96-93 96" fill="none" stroke="currentColor" strokeWidth="48" strokeLinecap="round" strokeLinejoin="round" opacity="0.65" />
		</svg>
	);
}
