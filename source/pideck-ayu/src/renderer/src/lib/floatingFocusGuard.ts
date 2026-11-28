/** An exiting popover must not pull focus out of a newer popover or dialog. */
export function preventStalePopoverAutoFocus(event: Event): void {
	const active = document.activeElement;
	const closing = event.currentTarget;
	if (!(active instanceof Element) || !(closing instanceof Element) || closing.contains(active)) return;
	if (active.closest('[data-slot="popover-content"][data-state="open"], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) {
		event.preventDefault();
		return;
	}
	// A newly opened content mounts before its FocusScope autofocus effect. During
	// that gap focus still belongs to its trigger, so the outgoing scope must not
	// restore its own trigger and dismiss the new content through focus-outside.
	const trigger = active.closest('[aria-expanded="true"][aria-controls]');
	const controlledId = trigger?.getAttribute("aria-controls");
	const controlled = controlledId ? document.getElementById(controlledId) : null;
	if (controlled && controlled !== closing && controlled.matches('[data-slot="popover-content"][data-state="open"]')) event.preventDefault();
}
