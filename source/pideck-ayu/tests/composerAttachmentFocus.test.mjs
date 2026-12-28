import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { ComposerAttachmentBar } = loadTsCommonJs("src/renderer/src/components/session/ComposerAttachmentBar.tsx", {
	stubs: {
		"../../i18n": { t: (key) => key, getI18nLocale: () => "en-US" },
		"../ui-shadcn/button": { Button: "button" },
		"./tiptap/caretBridge": {
			resolveComposerTipTapEditor: (root) => root?.editor,
			syncSelectionFromDom: (view) => view.syncCaret(),
			posToPlainOffset: (_editor, pos) => pos,
		},
	},
});

function findHandler(node, label) {
	if (Array.isArray(node)) {
		for (const child of node) {
			const handler = findHandler(child, label);
			if (handler) return handler;
		}
	}
	if (node?.props?.["aria-label"] === label || node?.props?.children === label) return node.props.onClick;
	return node?.props?.children ? findHandler(node.props.children, label) : undefined;
}

function fixture() {
	const ownerDocument = {};
	const button = { ownerDocument };
	const editorElement = {};
	const calls = [];
	const editorRef = {
		current: {
			editor: {
				state: { selection: { from: 0 } },
				view: {
					syncCaret: () => calls.push("sync caret"),
					focus() {
						calls.push("focus");
						ownerDocument.activeElement = editorElement;
					},
				},
			},
		},
	};
	const props = {
		editorRef,
		images: [{ type: "image", data: "QUJD", mimeType: "image/png" }],
		pasteFiles: [{ id: "paste", fileName: "snippet.txt", path: "snippet.txt", bytes: 3 }],
		fileReferences: [{ raw: "@doc.md", label: "doc.md", kind: "file", start: 0, end: 7 }],
		onPreview: () => {},
		onRemove: (index) => calls.push(`image:${index}`),
		onRemovePasteFile: (index) => calls.push(`paste:${index}`),
		onRemoveFileReference: (raw) => calls.push(`reference:${raw}`),
		onClear: () => calls.push("clear:images"),
		onClearPasteFiles: () => calls.push("clear:paste"),
		onClearFileReferences: () => calls.push("clear:references"),
	};
	const click = (label) => findHandler(ComposerAttachmentBar(props), label)({ currentTarget: button });
	return { ownerDocument, button, editorElement, calls, props, click };
}

for (const [label, removed] of [
	["app.imageRemove", ["image:0"]],
	["app.pasteFileRemove", ["paste:0"]],
	["Remove reference", ["reference:@doc.md"]],
	["app.clearImages", ["clear:images", "clear:paste", "clear:references"]],
]) {
	test(`${label} returns focus to the same composer after removing the attachment`, () => {
		const { ownerDocument, button, editorElement, calls, click } = fixture();
		ownerDocument.activeElement = button;
		click(label);
		assert.equal(ownerDocument.activeElement, editorElement);
		assert.deepEqual(calls, [...removed, "sync caret", "focus"]);
	});
}

test("an attachment action never steals focus from another pane or a dialog", () => {
	const { ownerDocument, button, calls, props, click } = fixture();
	const otherPane = {};
	ownerDocument.activeElement = otherPane;
	click("app.imageRemove");
	assert.equal(ownerDocument.activeElement, otherPane);
	const dialog = {};
	ownerDocument.activeElement = button;
	props.onRemovePasteFile = () => { ownerDocument.activeElement = dialog; };
	click("app.pasteFileRemove");
	assert.equal(ownerDocument.activeElement, dialog);
	assert.deepEqual(calls, ["image:0"]);
});

test("a composer ref changed during removal does not receive focus", () => {
	const { ownerDocument, button, props, click } = fixture();
	ownerDocument.activeElement = button;
	props.onRemove = () => {
		props.editorRef.current = { editor: { view: { focus: () => assert.fail("focused the replacement editor") } } };
	};
	click("app.imageRemove");
	assert.equal(ownerDocument.activeElement, button);
});
