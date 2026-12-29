import { afterEach, beforeEach, expect, test } from "bun:test";
import { block } from "../src/lib/mailing";
import { listMyPolls } from "../src/lib/myPolls";
import { recover, requestRecovery } from "../src/lib/recovery";
import { getRedisClient } from "../src/lib/redis";
import { identifyVisitor } from "../src/lib/visitor";
import { POST as createRoute } from "../src/pages/api/polls";
import { DELETE as deletePollRoute, GET as getPollRoute, PATCH as editPollRoute } from "../src/pages/api/polls/[id]";
import { addParticipant, Browser, call, createPoll, forgetAddresses, openConfirmationLinks, removeTestPolls, track } from "./helpers";
import { resend } from "./setup";

const OWNER = "owner@example.test";
const VOTER = "voter@example.test";
const dateOptions = [{ id: "d1", date: "2030-01-01" }];

async function forgetRecovery() {
	const keys = await getRedisClient().keys("recover:*");
	if (keys.length > 0) await getRedisClient().del(...keys);
}
beforeEach(async () => {
	resend.sent = [];
	resend.failing = false;
	await forgetAddresses();
	await forgetRecovery();
});
afterEach(async () => {
	await removeTestPolls();
	await forgetRecovery();
});

async function ownedPoll(browser: Browser, notificationEmails?: string) {
	const { id } = await (await call(createRoute, {}, { title: "Mine", dateOptions, ownerEmail: OWNER, notificationEmails }, browser)).json();
	track(id);
	return id as string;
}
let clients = 0;
async function ask(email: string) {
	await requestRecovery(email, `10.1.0.${++clients}`);
	await Bun.sleep(80); // The email leaves after the answer
	return resend.sent.splice(0).map(({ html }) => /my-polls\?token=([\w-]+)/.exec(html)?.[1] ?? "");
}
const enter = async (email: string, browser: Browser) => {
	const [token] = await ask(email);
	return recover(token, identifyVisitor(browser.cookies));
};
const view = async (id: string, browser: Browser) =>
	(await call(getPollRoute, { id }, undefined, browser)).json();

test("the owner manages the poll from another browser, and the first one still can", async () => {
	const [first, second] = [new Browser(), new Browser()];
	const id = await ownedPoll(first);
	await openConfirmationLinks();
	expect((await view(id, second)).canManage).toBe(false);

	expect(await enter(OWNER.toUpperCase(), second)).toBe(1);
	for (const browser of [first, second]) {
		expect(await view(id, browser)).toMatchObject({ canManage: true, ownerEmail: OWNER });
		expect(await listMyPolls(browser.cookies)).toMatchObject([{ id, isOwner: true }]);
	}
	expect((await view(id, new Browser())).canManage).toBe(false);
	expect((await call(deletePollRoute, { id }, undefined, second)).status).toBe(200);
});

test("an address left with an answer opens neither the answer nor the poll", async () => {
	const id = await createPoll(undefined, new Browser());
	await addParticipant(id, "Anna", new Browser(), VOTER);
	expect(await ask(VOTER)).toHaveLength(0);

	// Also when the same person owns another poll
	await ownedPoll(new Browser());
	await openConfirmationLinks();
	await addParticipant(id, "Owner", new Browser(), OWNER);
	const second = new Browser();
	expect(await enter(OWNER, second)).toBe(1);
	const poll = await view(id, second);
	expect(poll.canManage).toBe(false);
	expect(poll.participants.some((p: { isMine: boolean }) => p.isMine)).toBe(false);
});

test("an address opens nothing until confirmed, nor after it is removed", async () => {
	const owner = new Browser();
	const id = await ownedPoll(owner);
	expect((await view(id, owner)).ownerEmailPending).toBe(true);
	expect(await ask(OWNER)).toHaveLength(0);

	await openConfirmationLinks();
	const [token] = await ask(OWNER);
	await call(editPollRoute, { id }, { title: "Mine", dateOptions }, owner);
	const stranger = new Browser();
	expect(await recover(token, identifyVisitor(stranger.cookies))).toBe(0);
	expect((await view(id, stranger)).canManage).toBe(false);
	expect(await ask(OWNER)).toHaveLength(0);
});

test("getting activity emails does not give the right to manage the poll", async () => {
	await createPoll("friend@example.test", new Browser());
	expect(await ask("friend@example.test")).toHaveLength(0);
});

test("the same address in both fields gets one link, which confirms both", async () => {
	const owner = new Browser();
	const id = await ownedPoll(owner, OWNER);
	expect(resend.confirmations).toHaveLength(1);
	await openConfirmationLinks();
	expect(await view(id, owner)).toMatchObject({ ownerEmail: OWNER, notificationEmails: OWNER });
});

test("a link works once, and made up ones never do", async () => {
	await ownedPoll(new Browser());
	await openConfirmationLinks();
	const [token] = await ask(OWNER);
	expect(await getRedisClient().ttl((await getRedisClient().keys("recover:link:*"))[0])).toBeLessThanOrEqual(900);

	expect(await recover(token, "first")).toBe(1);
	expect(await recover(token, "second")).toBeNull();
	expect(await recover("made-up", "second")).toBeNull();
	expect(await recover("", "second")).toBeNull();
});

test("requests are limited by client and by address, and unknown or blocked addresses get nothing", async () => {
	await ownedPoll(new Browser());
	await openConfirmationLinks();
	expect(await ask("stranger@example.test")).toHaveLength(0);
	expect(await ask("not an email")).toHaveLength(0);

	expect(await requestRecovery("a@example.test", "10.2.0.1")).toBe(true);
	expect(await requestRecovery(OWNER, "10.2.0.1")).toBe(false);

	expect(await ask(OWNER)).toHaveLength(1);
	expect(await ask(OWNER)).toHaveLength(0); // Less than a minute later

	await forgetAddresses();
	await block(OWNER);
	expect(await ask(OWNER)).toHaveLength(0);
});

test("the owner's address and the browsers let in are not shown to others", async () => {
	const id = await ownedPoll(new Browser());
	await openConfirmationLinks();
	const second = new Browser();
	await enter(OWNER, second);

	expect(JSON.stringify(await view(id, new Browser()))).not.toContain(OWNER);
	expect(JSON.stringify(await view(id, second))).not.toMatch(/otherOwners|pendingOwner/);
});
