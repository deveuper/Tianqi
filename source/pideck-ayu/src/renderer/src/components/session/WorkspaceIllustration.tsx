/** A theme-aware illustration of a message branching into work and review. */
export function WorkspaceIllustration() {
	return (
		<svg className="workspace-illustration" width="340" height="224" viewBox="0 0 340 224" fill="none" aria-hidden="true">
			<path className="workspace-illustration-grid" d="M26 36h288M26 70h288M26 104h288M26 138h288M26 172h288M26 206h288M52 18v188M86 18v188M120 18v188M154 18v188M188 18v188M222 18v188M256 18v188M290 18v188" />
			<path className="workspace-illustration-route" d="M158 116h19a14 14 0 0 0 14-14V65a14 14 0 0 1 14-14h26m-73 65h19a14 14 0 0 1 14 14v36a14 14 0 0 0 14 14h26" />
			<rect className="workspace-illustration-node workspace-illustration-node-main" x="30" y="73" width="127" height="86" rx="12" />
			<rect className="workspace-illustration-chip" x="46" y="89" width="28" height="27" rx="7" />
			<path className="workspace-illustration-symbol" d="m55 97 5 5-5 5m9 0h4" />
			<path className="workspace-illustration-line" d="M86 98h49m-49 8h30m-69 32h84" />
			<rect className="workspace-illustration-node" x="231" y="24" width="82" height="56" rx="10" />
			<path className="workspace-illustration-symbol" d="m247 46-5 5 5 5m10-10 5 5-5 5" />
			<path className="workspace-illustration-line" d="M273 46h24m-24 10h14" />
			<rect className="workspace-illustration-node" x="231" y="151" width="82" height="56" rx="10" />
			<circle className="workspace-illustration-chip" cx="252" cy="179" r="11" />
			<path className="workspace-illustration-symbol" d="m247 179 3 3 6-6" />
			<path className="workspace-illustration-line" d="M273 174h24m-24 10h14" />
			<circle className="workspace-illustration-joint" cx="191" cy="116" r="4" />
			<circle className="workspace-illustration-joint" cx="231" cy="51" r="3" />
			<circle className="workspace-illustration-joint" cx="231" cy="180" r="3" />
		</svg>
	);
}
