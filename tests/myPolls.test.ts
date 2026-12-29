import { afterEach, expect, test } from "bun:test";
import { listMyPolls } from "../src/lib/myPolls";
import { getRedisClient } from "../src/lib/redis";
import { PATCH as editRoute } from "../src/pages/api/polls/[id]";
import { addParticipant, Browser, call, createPoll, deleteParticipant, removeTestPolls } from "./helpers";

afterEach(removeTestPolls);

const idsFor = async (browser: Browser) =>
	(await listMyPolls(browser.cookies)).map(({ id }) => id);

test("a browser finds the polls it created or answered, and no others", async () => {
	const [owner, voter] = [new Browser(), new Browser()];
	const id = await createPoll(undefined, owner);
	await createPoll(undefined, new Browser());
	await addParticipant(id, "Anna", voter);

	expect(await listMyPolls(owner.cookies)).toMatchObject([
		{ id, isOwner: true, isActive: true, answers: 1, best: { people: 1 } },
	]);
	expect(await listMyPolls(voter.cookies)).toMatchObject([{ id, isOwner: false }]);
	expect(await idsFor(new Browser())).toEqual([]);
});

test("a poll leaves the list with the entry, or when it is deleted", async () => {
	const [owner, voter] = [new Browser(), new Browser()];
	const id = await createPoll(undefined, owner);
	const entry = await addParticipant(id, "Anna", voter);

	await deleteParticipant(id, entry.id, voter);
	expect(await idsFor(voter)).toEqual([]);

	await getRedisClient().del(`poll:${id}`);
	expect(await idsFor(owner)).toEqual([]);
});

test("a date added later asks for an answer", async () => {
	const [owner, voter] = [new Browser(), new Browser()];
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "Anna", voter);
	expect((await listMyPolls(voter.cookies))[0].needsAnswer).toBe(false);

	const [{ best }] = await listMyPolls(owner.cookies);
	await call(editRoute, { id }, {
		title: "Test poll",
		dateOptions: [...best.options, { date: "2030-01-02" }],
	}, owner);

	expect((await listMyPolls(voter.cookies))[0].needsAnswer).toBe(true);
	expect((await listMyPolls(owner.cookies))[0].needsAnswer).toBe(false);
});
