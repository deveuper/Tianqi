import { useLayoutEffect, useRef, useState } from "react";
import { composerDensity } from "../utils/responsiveWorkbench";

/** Measure the actual composer, including split panes and Electron zoom. */
export function useComposerDensity() {
	const ref = useRef<HTMLDivElement>(null);
	const [density, setDensity] = useState(() => composerDensity(window.innerWidth));
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const update = () => setDensity(composerDensity(element.getBoundingClientRect().width));
		update();
		const observer = new ResizeObserver(update);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	return { ref, density };
}
