import { afterEach, beforeEach, expect, test } from "bun:test";
import { clientIp, requestMagicLink } from "../src/lib/auth";
import { getRedisClient } from "../src/lib/redis";
import { forgetLoginLimits } from "./helpers";
import { resend } from "./setup";

const ADMIN = "admin@example.test";

beforeEach(async () => {
	resend.sent = [];
	resend.failing = false;
	await forgetLoginLimits();
});
afterEach(async () => {
	delete process.env.CLIENT_IP_HEADER;
	await forgetLoginLimits();
	const links = await getRedisClient().keys("admin:login:*");
	if (links.length > 0) await getRedisClient().del(...links);
});

// The email leaves after the answer
const settle = () => Bun.sleep(100);

test("every request blocks its address for 15 seconds, also with a wrong email", async () => {
	expect(await requestMagicLink("stranger@example.test", "10.0.0.1")).toEqual({ accepted: true, wait: 15 });
	const blocked = await requestMagicLink(ADMIN, "10.0.0.1");
	await settle();

	expect(blocked.accepted).toBe(false);
	expect(blocked.wait).toBeGreaterThan(0);
	expect(blocked.wait).toBeLessThanOrEqual(15);
	expect(await getRedisClient().ttl("admin:login-cooldown:ip:10.0.0.1")).toBeLessThanOrEqual(15);
	expect(resend.sent).toHaveLength(0);
});

test("a blocked address does not lock the administrator out", async () => {
	await requestMagicLink("bot@example.test", "10.0.0.1");
	await requestMagicLink(ADMIN, "10.0.0.2");
	await settle();

	expect(resend.sent.map((mail) => mail.to)).toEqual([[ADMIN]]);
});

test("many addresses together cannot flood the administrator", async () => {
	for (let i = 1; i <= 5; i++) await requestMagicLink(ADMIN, `10.0.0.${i}`);
	await settle();

	expect(resend.sent).toHaveLength(1);
});

test("the proxy header is only believed when configured", () => {
	const request = new Request("http://app.test/", {
		headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.7" },
	});
	expect(clientIp(request, "10.0.0.1")).toBe("10.0.0.1");

	process.env.CLIENT_IP_HEADER = "X-Forwarded-For";
	expect(clientIp(request, "10.0.0.1")).toBe("203.0.113.7"); // Not the forged first one
	expect(clientIp(new Request("http://app.test/"), "10.0.0.1")).toBe("10.0.0.1");
});
