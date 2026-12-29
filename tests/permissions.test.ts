import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { logIn, logOut, requestMagicLink } from "../src/lib/auth";
import { getRedisClient } from "../src/lib/redis";
import { GET as listRoute } from "../src/pages/api/polls";
import { DELETE as deletePollRoute, GET as getPollRoute } from "../src/pages/api/polls/[id]";
import { addParticipant, Browser, call, createPoll, deleteParticipant, removeTestPolls } from "./helpers";
import { resend } from "./setup";

const admin = new Browser();

// Logs in for real, through the emailed link
beforeAll(async () => {
	await getRedisClient().del("admin:login-cooldown:admin@example.test");
	resend.sent = [];
	resend.failing = false;
	requestMagicLink("admin@example.test");
	for (let i = 0; i < 40 && resend.sent.length === 0; i++) await Bun.sleep(25);
	const token = /token=([\w-]+)/.exec(resend.sent[0].html)?.[1] ?? "";
	expect(await logIn(token, admin.cookies)).toBe(true);
});
afterAll(() => logOut(admin.cookies));
afterEach(removeTestPolls);

const view = async (id: string, browser: Browser) =>
	(await call(getPollRoute, { id }, undefined, browser)).json();
const deletePoll = async (id: string, browser: Browser) =>
	(await call(deletePollRoute, { id }, undefined, browser)).status;

test("the owner can delete the poll, with its activity", async () => {
	const owner = new Browser();
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "Anna");

	expect(await deletePoll(id, owner)).toBe(200);
	expect(await getRedisClient().exists(`poll:${id}`, `poll:${id}:activity`)).toBe(0);
});

test("the administrator can delete any poll", async () => {
	expect(await deletePoll(await createPoll(undefined, new Browser()), admin)).toBe(200);
});

test("strangers, voters and owners of other polls cannot delete the poll", async () => {
	const id = await createPoll(undefined, new Browser());
	const voter = new Browser();
	await addParticipant(id, "Anna", voter);
	const otherOwner = new Browser();
	await createPoll(undefined, otherOwner);

	for (const browser of [new Browser(), voter, otherOwner]) {
		expect(await deletePoll(id, browser)).toBe(401);
	}
	expect((await view(id, voter)).id).toBe(id);
});

test("a poll without an owner can only be deleted by the administrator", async () => {
	const owner = new Browser();
	const id = await createPoll(undefined, owner);
	const redis = getRedisClient();
	const { ownerHash, ...oldPoll } = JSON.parse((await redis.get(`poll:${id}`)) ?? "");
	await redis.set(`poll:${id}`, JSON.stringify(oldPoll));

	expect(await deletePoll(id, new Browser())).toBe(401);
	expect(await deletePoll(id, owner)).toBe(401);
	expect(await deletePoll(id, admin)).toBe(200);
});

test("an entry can be deleted by its author, the owner and the administrator", async () => {
	const [owner, voter] = [new Browser(), new Browser()];
	const id = await createPoll(undefined, owner);

	for (const browser of [voter, owner, admin]) {
		const entry = await addParticipant(id, "Anna", voter);
		expect((await deleteParticipant(id, entry.id, browser)).status).toBe(200);
	}
	expect((await view(id, voter)).participants).toHaveLength(0);
});

test("an entry cannot be deleted by anyone else, whatever they send", async () => {
	const [voter, otherVoter] = [new Browser(), new Browser()];
	const id = await createPoll(undefined, new Browser());
	const entry = await addParticipant(id, "Anna", voter);
	await addParticipant(id, "Marco", otherVoter);
	const forger = new Browser();
	const stored = JSON.parse((await getRedisClient().get(`poll:${id}`)) ?? "");
	forger.jar.set("dodlydo-visitor", stored.participants[0].guestHash);
	forger.jar.set("dodlydo-guest", stored.participants[0].guestHash);

	for (const browser of [new Browser(), otherVoter, forger]) {
		expect((await deleteParticipant(id, entry.id, browser)).status).toBe(403);
	}
});

test("entries from before the visitor cookie still belong to their author", async () => {
	const id = await createPoll(undefined, new Browser());
	const entry = await addParticipant(id, "Anna", new Browser());
	const redis = getRedisClient();
	const poll = JSON.parse((await redis.get(`poll:${id}`)) ?? "");
	delete poll.participants[0].guestHash;
	poll.participants[0].guestId = "old-guest";
	await redis.set(`poll:${id}`, JSON.stringify(poll));
	const author = new Browser();
	author.jar.set("dodlydo-guest", "old-guest");

	expect(JSON.stringify(await view(id, new Browser()))).not.toContain("old-guest");
	expect((await deleteParticipant(id, entry.id, new Browser())).status).toBe(403);
	expect((await deleteParticipant(id, entry.id, author)).status).toBe(200);
});

test("emails are only shown to who manages the poll and to who entered them", async () => {
	const [owner, voter] = [new Browser(), new Browser()];
	const id = await createPoll("notify@example.test", owner);
	await addParticipant(id, "Anna", voter);
	await addParticipant(id, "Marco", new Browser());

	expect(JSON.stringify(await view(id, new Browser()))).not.toContain("@example.test");

	const own = await view(id, voter);
	expect(own.participants.map((p: { email?: string }) => p.email)).toEqual(["Anna@example.test", undefined]);
	expect(own.participants.map((p: { isMine: boolean }) => p.isMine)).toEqual([true, false]);
	expect(own.notificationEmails).toBeUndefined();
	expect(own.canManage).toBe(false);

	for (const browser of [owner, admin]) {
		const full = await view(id, browser);
		expect(full.canManage).toBe(true);
		expect(full.notificationEmails).toBe("notify@example.test");
		expect(full.participants[1].email).toBe("Marco@example.test");
	}
});

test("secrets and their hashes never leave the server", async () => {
	const owner = new Browser();
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "Anna", owner);
	const list = await (await call(listRoute, {}, undefined, admin)).text();

	for (const text of [JSON.stringify(await view(id, owner)), list]) {
		expect(text).toContain(id);
		expect(text).not.toMatch(/ownerHash|guestHash|guestId/);
	}
});

test("only the administrator can list all polls", async () => {
	expect((await call(listRoute, {}, undefined, new Browser())).status).toBe(401);
	expect((await call(listRoute, {}, undefined, admin)).status).toBe(200);
});
