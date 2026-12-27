// iOS 键盘可同时缩短并上移可视区域，布局视口的 100dvh 仍可能保持不变。
export function trackWebViewport() {
	const root = document.documentElement;
	const viewport = window.visualViewport;
	const sync = () => {
		// 双指缩放时让浏览器自由平移，不把放大后的页面挤回可视区。
		if (viewport && viewport.scale !== 1) return;
		const height = viewport?.height ?? window.innerHeight;
		root.style.setProperty("--web-height", `${height}px`);
		root.style.setProperty("--web-top", `${Math.max(0, viewport?.offsetTop ?? 0)}px`);
		root.toggleAttribute("data-web-compact", height < 420);
	};
	sync();
	window.addEventListener("resize", sync);
	viewport?.addEventListener("resize", sync);
	viewport?.addEventListener("scroll", sync);
	return () => {
		window.removeEventListener("resize", sync);
		viewport?.removeEventListener("resize", sync);
		viewport?.removeEventListener("scroll", sync);
		root.style.removeProperty("--web-height");
		root.style.removeProperty("--web-top");
		root.removeAttribute("data-web-compact");
	};
}
