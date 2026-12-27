import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { webServiceLinks, isPrivateWebAddress } = loadTsCommonJs("src/renderer/src/components/app/settings/mobileLink.ts");
const host = "192.168.1.5";
const addresses = [{ address: host, isPrivate: true, interfaceName: "Wi-Fi", cidr: null }];
const saved = { webServiceEnabled: true, webServiceHost: host, webServicePort: 8765 };
const running = { running: true, host, port: 8765, requiresAuth: true, token: "test+token/=#" };

test("loopback opens the actual local service without a token and never offers a LAN QR", () => {
	const local = { ...saved, webServiceHost: "127.0.0.1" };
	const links = webServiceLinks(local, local, "8765", { ...running, host: local.webServiceHost, requiresAuth: false }, addresses);
	assert.equal(links.openUrl, "http://127.0.0.1:8765/?web=2");
	assert.equal(links.qrUrl, "");
});

test("only a saved private interface gets an authenticated link, with token in the fragment only", () => {
	const links = webServiceLinks(saved, saved, "8765", running, addresses);
	assert.equal(links.origin, "http://192.168.1.5:8765");
	assert.equal(links.qrUrl, "http://192.168.1.5:8765/?web=2#token=test%2Btoken%2F%3D%23");
	assert.equal(links.openUrl, links.qrUrl);
	assert.equal(webServiceLinks(saved, saved, "8765", { ...running, token: "new" }, addresses).qrUrl, links.origin + "/?web=2#token=new");
});

test("unsaved host, port or enable changes block QR, open and restart", () => {
	for (const [patch, input] of [[{ webServiceHost: "127.0.0.1" }, "8765"], [{ webServiceEnabled: false }, "8765"], [{ webServicePort: 9999 }, "9999"], [{}, ""], [{}, "9999"]]) {
		const links = webServiceLinks(saved, { ...saved, ...patch }, input, running, addresses);
		assert.equal(links.origin, "http://192.168.1.5:8765");
		assert.equal(links.openUrl, "");
		assert.equal(links.qrUrl, "");
		assert.equal(links.canRestart, false);
	}
});

test("an offline, mismatched, unauthenticated or unavailable service cannot produce links", () => {
	for (const status of [null, ...[{ running: false }, { host: "127.0.0.1" }, { port: 8766 }, { requiresAuth: false }, { token: "" }, { token: " " }].map((patch) => ({ ...running, ...patch }))]) {
		const links = webServiceLinks(saved, saved, "8765", status, addresses);
		assert.equal(links.openUrl, "");
		assert.equal(links.qrUrl, "");
	}
	assert.equal(webServiceLinks(saved, saved, "8765", running, []).qrUrl, "");
	assert.equal(webServiceLinks({ ...saved, webServiceEnabled: false }, saved, "8765", running, addresses).qrUrl, "");
});

test("only canonical RFC 1918 IPv4 from a private local adapter can be selected", () => {
	for (const address of ["10.0.0.1", "172.16.0.1", "172.31.255.1", "192.168.1.1"]) assert.equal(isPrivateWebAddress({ address, isPrivate: true }), true);
	assert.equal(isPrivateWebAddress({ address: host, isPrivate: false }), false);
	for (const address of ["0.0.0.0", "127.0.0.1", "8.8.8.8", "172.15.1.1", "172.32.1.1", "100.64.0.1", "169.254.0.1", "::", "::1", "10.00.1.1", "10.0.1.256", "10.0.1.1@example.org"]) {
		assert.equal(isPrivateWebAddress({ address, isPrivate: true }), false, address);
	}
});

test("legacy loopback hosts still open locally and do not offer a QR code", () => {
	for (const host of ["localhost", "::1"]) {
		const local = { ...saved, webServiceHost: host };
		const links = webServiceLinks(local, local, "8765", { ...running, host, requiresAuth: false }, addresses);
		assert.equal(links.openUrl, host === "::1" ? "http://[::1]:8765/?web=2" : "http://localhost:8765/?web=2");
		assert.equal(links.qrUrl, "");
	}
});
