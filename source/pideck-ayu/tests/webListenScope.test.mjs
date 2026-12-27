import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { canListenOnWebHost, isWebLoopback } = loadTsCommonJs("src/main/web/WebNetwork.ts");
const interfaces = {
	"Wi-Fi": ["10.1.2.3", "172.31.0.4", "192.168.5.9", "172.32.0.5", "203.0.113.7"].map((address) => ({ address, internal: false })),
	loopback: [{ address: "192.168.5.10", internal: true }],
};

test("mobile access uses an assigned private interface, loopback remains local", () => {
	for (const host of ["127.0.0.1", "::1", "localhost"]) {
		assert.ok(isWebLoopback(host));
		assert.ok(canListenOnWebHost(host, {}));
	}
	for (const host of ["10.1.2.3", "172.31.0.4", "192.168.5.9"]) {
		assert.equal(isWebLoopback(host), false);
		assert.ok(canListenOnWebHost(host, interfaces));
		assert.equal(canListenOnWebHost(host, {}), false);
	}
	for (const host of ["", "0.0.0.0", "::", "192.168.5.10", "192.168.5.11", "172.32.0.5", "203.0.113.7", "example.com"]) {
		assert.equal(canListenOnWebHost(host, interfaces), false, host);
	}
});
