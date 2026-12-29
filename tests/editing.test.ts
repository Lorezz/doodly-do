import { afterEach, expect, test } from "bun:test";
import { PATCH as editPollRoute, GET as getPollRoute } from "../src/pages/api/polls/[id]";
import { PATCH as editEntryRoute } from "../src/pages/api/polls/[id]/participants/[participantId]";
import type { Participant } from "../src/store/pollStore";
import { addParticipant, Browser, call, createPoll, removeTestPolls } from "./helpers";

afterEach(removeTestPolls);

const view = async (id: string, browser = new Browser()) =>
	(await call(getPollRoute, { id }, undefined, browser)).json();
const editPoll = (id: string, changes: object, browser: Browser) =>
	call(editPollRoute, { id }, {
		title: "Test poll",
		dateOptions: [{ id: "d1", date: "2030-01-01" }],
		...changes,
	}, browser);
const editEntry = (id: string, participantId: string, changes: object, browser: Browser) =>
	call(editEntryRoute, { id, participantId }, {
		name: "Anna",
		availability: { d1: true },
		...changes,
	}, browser);

test("the author can edit their entry, which stays the same entry", async () => {
	const voter = new Browser();
	const id = await createPoll(undefined, new Browser());
	const entry = await addParticipant(id, "Anna", voter);
	const response = await editEntry(id, entry.id, {
		name: "Anna B.", availability: { d1: false }, numPersons: 3, note: "Late",
	}, voter);

	expect(response.status).toBe(200);
	const { participants } = await view(id, voter);
	expect(participants).toHaveLength(1);
	expect(participants[0]).toMatchObject({
		id: entry.id, name: "Anna B.", availability: { d1: false }, numPersons: 3, note: "Late", isMine: true,
	});
});

test("nobody else can edit an entry, not even the poll owner", async () => {
	const owner = new Browser();
	const id = await createPoll(undefined, owner);
	const entry = await addParticipant(id, "Anna", new Browser());

	for (const browser of [owner, new Browser()]) {
		expect((await editEntry(id, entry.id, { name: "Hacked" }, browser)).status).toBe(403);
	}
	expect((await view(id)).participants[0].name).toBe("Anna");
});

test("an edited entry cannot change its id or its author", async () => {
	const [voter, thief] = [new Browser(), new Browser()];
	const id = await createPoll(undefined, new Browser());
	const entry = await addParticipant(id, "Anna", voter);
	await editEntry(id, entry.id, { id: "other", guestHash: "other", isMine: false }, voter);

	expect((await view(id, voter)).participants[0]).toMatchObject({ id: entry.id, isMine: true });
	expect((await view(id, thief)).participants[0].isMine).toBe(false);
});

test("only the owner can edit the poll", async () => {
	const [owner, voter] = [new Browser(), new Browser()];
	const id = await createPoll("notify@example.test", owner);
	await addParticipant(id, "Anna", voter);

	for (const browser of [voter, new Browser()]) {
		expect((await editPoll(id, { title: "Hacked" }, browser)).status).toBe(403);
	}
	expect((await editPoll(id, { title: "New title", description: "More" }, owner)).status).toBe(200);
	expect(await view(id, owner)).toMatchObject({ title: "New title", description: "More", canManage: true });
	expect((await view(id, owner)).participants).toHaveLength(1);
});

test("answers survive a new location and new dates, which start unanswered", async () => {
	const owner = new Browser();
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "Anna");
	await editPoll(id, {
		dateOptions: [{ date: "2030-02-02" }, { id: "d1", date: "2030-01-01", location: "Park" }],
	}, owner);

	const poll = await view(id);
	expect(poll.dateOptions[1]).toEqual({ id: "d1", date: "2030-01-01", location: "Park" });
	expect(poll.participants[0].availability).toEqual({ d1: true });
});

test("changing the day or time of an option clears its answers", async () => {
	for (const change of [{ date: "2030-01-02" }, { date: "2030-01-01", time: "20:00" }]) {
		const owner = new Browser();
		const id = await createPoll(undefined, owner);
		await addParticipant(id, "Anna");
		await editPoll(id, { dateOptions: [{ id: "d1", ...change }] }, owner);

		const poll = await view(id);
		expect(poll.dateOptions[0]).toMatchObject(change);
		expect(poll.dateOptions[0].id).not.toBe("d1");
		expect(poll.participants[0].availability).toEqual({});
	}
});

test("invalid changes are refused and leave the poll as it was", async () => {
	const owner = new Browser();
	const id = await createPoll(undefined, owner);
	const before = await view(id, owner);
	for (const changes of [{ title: " " }, { dateOptions: [] }, { dateOptions: [{ date: "soon" }] }]) {
		expect((await editPoll(id, changes, owner)).status).toBe(400);
	}
	expect(await view(id, owner)).toEqual(before);
	expect((await editPoll("missing", {}, owner)).status).toBe(404);
});

test("simultaneous votes and edits are all kept", async () => {
	const owner = new Browser();
	const id = await createPoll(undefined, owner);
	const names = Array.from({ length: 15 }, (_, i) => `Guest ${i}`);
	await Promise.all([
		...names.map((name) => addParticipant(id, name, new Browser())),
		editPoll(id, { title: "Edited meanwhile" }, owner),
	]);

	const poll = await view(id);
	expect(poll.title).toBe("Edited meanwhile");
	expect(poll.participants.map((p: Participant) => p.name).sort()).toEqual(names.sort());
});
