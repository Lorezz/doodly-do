import { afterEach, expect, test } from "bun:test";
import { getRedisClient } from "../src/lib/redis";
import { cleanupOldPolls } from "../src/lib/scheduler";
import { removeTestPolls, storePoll } from "./helpers";

afterEach(removeTestPolls);

const exists = async (id: string) =>
	(await getRedisClient().exists(`poll:${id}`)) === 1;

test("a poll is deleted 30 days after its last date, with its activity", async () => {
	const id = await storePoll(90, [-60, -32]);
	await cleanupOldPolls();

	expect(await exists(id)).toBe(false);
	expect(await getRedisClient().exists(`poll:${id}:activity`)).toBe(0);
});

test("an old poll is kept while a date is still ahead", async () => {
	const id = await storePoll(60, [-40, 10]);
	await cleanupOldPolls();

	expect(await exists(id)).toBe(true);
});

test("a poll is kept for 30 days after its last date, whatever the order", async () => {
	const id = await storePoll(90, [-28, -60]);
	await cleanupOldPolls();

	expect(await exists(id)).toBe(true);
});

test("a recent poll is kept even if its dates are long past", async () => {
	const id = await storePoll(1, [-100]);
	await cleanupOldPolls();

	expect(await exists(id)).toBe(true);
});

test("without a readable date the creation date counts", async () => {
	const old = await storePoll(31, ["not a date"]);
	const recent = await storePoll(29, ["not a date"]);
	await cleanupOldPolls();

	expect(await exists(old)).toBe(false);
	expect(await exists(recent)).toBe(true);
});
