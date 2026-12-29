import { afterEach, beforeEach, expect, test } from "bun:test";
import { getRedisClient } from "../src/lib/redis";
import { retryCancellations } from "../src/lib/scheduler";
import { DELETE as deletePollRoute } from "../src/pages/api/polls/[id]";
import { addParticipant, Browser, call, createPoll, removeTestPolls, storePoll } from "./helpers";
import { resend } from "./setup";

beforeEach(() => {
	resend.sent = [];
	resend.failing = false;
});
afterEach(removeTestPolls);

const owner = new Browser();
const remove = (id: string, query = "?notify=true", browser = owner) =>
	call(deletePollRoute, { id }, undefined, browser, query);
const pending = (id: string) => getRedisClient().exists(`cancelled:${id}`);
const recipients = () => resend.sent.map((mail) => mail.to.join()).sort();

// Emails leave after the answer to the request
async function waitFor(condition: () => boolean | Promise<boolean>) {
	for (let i = 0; i < 120 && !(await condition()); i++) await Bun.sleep(25);
	expect(await condition()).toBe(true);
}

test("everyone who left an address is told, once and separately", async () => {
	const id = await createPoll("follower@example.test", owner);
	await addParticipant(id, "anna");
	await addParticipant(id, "marco");
	await addParticipant(id, "anna again", undefined, "ANNA@example.test");
	await addParticipant(id, "noemail", undefined, "");
	const response = await remove(id);

	expect(await response.json()).toMatchObject({ notified: 3 });
	await waitFor(() => resend.sent.length === 3);
	expect(recipients()).toEqual(["anna@example.test", "follower@example.test", "marco@example.test"]);
	expect(resend.sent[0].subject).toBe("Poll cancelled: Test poll");
	expect(resend.sent[0].html).toContain("Tue, Jan 1, 2030");
	expect(await getRedisClient().exists(`poll:${id}`)).toBe(0);
	expect(await pending(id)).toBe(0); // No address is kept
});

test("nobody is told unless the owner asks", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna");

	expect(await (await remove(id, "")).json()).toMatchObject({ notified: 0 });
	expect(await pending(id)).toBe(0);
});

test("nobody is told about a poll that is over", async () => {
	const id = await storePoll(10, [-3, -2]);
	await addParticipant(id, "anna");
	const redis = getRedisClient();
	const poll = JSON.parse((await redis.get(`poll:${id}`)) ?? "");
	const own = JSON.parse((await redis.get(`poll:${await createPoll(undefined, owner)}`)) ?? "");
	await redis.set(`poll:${id}`, JSON.stringify({ ...poll, ownerHash: own.ownerHash }));

	const response = await remove(id);
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({ notified: 0 });
});

test("a stranger can neither delete the poll nor trigger emails", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna");

	expect((await remove(id, "?notify=true", new Browser())).status).toBe(401);
	expect(await pending(id)).toBe(0);
	expect(await getRedisClient().exists(`poll:${id}`)).toBe(1);
});

test("refused emails are retried by the hourly run, but not forever", async () => {
	const redis = getRedisClient();
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna");
	resend.failing = true;
	await remove(id);
	await waitFor(async () => (await redis.get(`cancelled:${id}`))?.includes('"failures":1') ?? false);
	resend.failing = false;
	await retryCancellations();
	expect(recipients()).toEqual(["anna@example.test"]);

	const other = await createPoll(undefined, owner);
	await addParticipant(other, "anna");
	resend.failing = true;
	await remove(other);
	await waitFor(async () => (await redis.get(`cancelled:${other}`))?.includes('"failures":1') ?? false);
	await retryCancellations();
	await retryCancellations();
	expect(await pending(other)).toBe(0);
});

test("when the provider asks to slow down, the email is sent a little later", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna");
	resend.rateLimited = 1;
	await remove(id);
	await waitFor(() => resend.sent.length === 1);
});
