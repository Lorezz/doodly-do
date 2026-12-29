import { afterEach, beforeEach, expect, test } from "bun:test";
import { getRedisClient } from "../src/lib/redis";
import { sendActivityNotifications } from "../src/lib/scheduler";
import { addParticipant, createPoll, deleteParticipant, removeTestPolls } from "./helpers";
import { resend } from "./setup";

beforeEach(() => {
	resend.sent = [];
	resend.failing = false;
});
afterEach(removeTestPolls);

test("a new participant triggers an email to every notification address", async () => {
	const id = await createPoll("a@example.test; b@example.test");
	await addParticipant(id, "Anna");
	await sendActivityNotifications();

	expect(resend.sent).toHaveLength(1);
	expect(resend.sent[0].to).toEqual(["a@example.test", "b@example.test"]);
	expect(resend.sent[0].from).toBe("Test <test@example.test>");
	expect(resend.sent[0].subject).toContain("Test poll");
	expect(resend.sent[0].html).toContain(`http://app.test/poll/${id}`);
});

test("a removed participant triggers an email too", async () => {
	const id = await createPoll("a@example.test");
	const participant = await addParticipant(id, "Anna");
	await sendActivityNotifications();
	await deleteParticipant(id, participant.id);
	await sendActivityNotifications();

	expect(resend.sent).toHaveLength(2);
});

test("no email without activity or without notification addresses", async () => {
	await createPoll("a@example.test");
	await addParticipant(await createPoll(), "Anna");
	await sendActivityNotifications();

	expect(resend.sent).toHaveLength(0);
});

test("the same activity is notified only once", async () => {
	const id = await createPoll("a@example.test");
	await addParticipant(id, "Anna");
	await sendActivityNotifications();
	await sendActivityNotifications();

	expect(resend.sent).toHaveLength(1);
});

test("what was already notified is remembered in Redis, not only in memory", async () => {
	const id = await createPoll("a@example.test");
	await addParticipant(id, "Anna");
	await sendActivityNotifications();

	expect(await getRedisClient().exists(`poll:${id}:activity`)).toBe(0);
});

test("a refused email is retried on the next run", async () => {
	const id = await createPoll("a@example.test");
	await addParticipant(id, "Anna");
	resend.failing = true;
	await sendActivityNotifications();
	resend.failing = false;
	await sendActivityNotifications();

	expect(resend.sent).toHaveLength(1);
});
