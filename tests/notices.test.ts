import { afterEach, beforeEach, expect, test } from "bun:test";
import { sendChangeNotices } from "../src/lib/scheduler";
import { GET as getPollRoute, PATCH as editPollRoute } from "../src/pages/api/polls/[id]";
import { PATCH as editEntryRoute } from "../src/pages/api/polls/[id]/participants/[participantId]";
import { addParticipant, Browser, call, createPoll, removeTestPolls } from "./helpers";
import { resend } from "./setup";

beforeEach(() => {
	resend.sent = [];
	resend.failing = false;
});
afterEach(removeTestPolls);

const owner = new Browser();
const D1 = { id: "d1", date: "2030-01-01" };
const edit = (id: string, changes: object) =>
	call(editPollRoute, { id }, { title: "Test poll", dateOptions: [D1], ...changes }, owner);
const recipients = () => resend.sent.map((mail) => mail.to.join()).sort();

test("participants with an email hear about a change, each in their own message", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna");
	await addParticipant(id, "marco");
	await addParticipant(id, "noemail", undefined, "");
	await addParticipant(id, "typo", undefined, "not-an-address");
	await edit(id, { dateOptions: [{ id: "d1", date: "2030-01-02", time: "20:00" }] });
	await sendChangeNotices();

	expect(recipients()).toEqual(["anna@example.test", "marco@example.test"]);
	const { subject, html } = resend.sent[0];
	expect(subject).toBe("The poll has changed: Test poll");
	expect(html).toContain("Date removed: Tue, Jan 1, 2030");
	expect(html).toContain("Date added: Wed, Jan 2, 2030 at 20:00");
	expect(html).toContain("Some dates still need your answer");
	expect(html).toContain(`http://app.test/poll/${id}`);
});

test("several edits become one summary, sent once", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna");
	await edit(id, { title: "Second" });
	await edit(id, { title: "Third", dateOptions: [{ ...D1, location: "Park" }] });
	await sendChangeNotices();
	await sendChangeNotices();

	expect(resend.sent).toHaveLength(1);
	expect(resend.sent[0].html).toContain("New title: Third (it was Test poll)");
	expect(resend.sent[0].html).toContain("New place: Tue, Jan 1, 2030, Park");
	expect(resend.sent[0].html).not.toContain("Second");
	expect(resend.sent[0].html).not.toContain("need your answer");
});

test("nothing is sent when participants have nothing to know", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna");
	await edit(id, {}); // Saved without changes
	await edit(id, { notificationEmails: "me@example.test" }); // Private to the owner
	await sendChangeNotices();
	await edit(id, { title: "Mistake" });
	await edit(id, {}); // Changed back
	await sendChangeNotices();

	expect(resend.sent).toHaveLength(0);
});

test("who answers after the change is not told about it", async () => {
	const voter = new Browser();
	const id = await createPoll(undefined, owner);
	const entry = await addParticipant(id, "anna", voter);
	await addParticipant(id, "marco");
	await edit(id, { title: "New" });
	await addParticipant(id, "late");
	await call(editEntryRoute, { id, participantId: entry.id }, {
		name: "anna", email: "anna@example.test", availability: { d1: true },
	}, voter);
	await sendChangeNotices();

	expect(recipients()).toEqual(["marco@example.test"]);
});

test("an address left with two answers gets one email", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna", undefined, "same@example.test");
	await addParticipant(id, "marco", undefined, "Same@example.test");
	await edit(id, { title: "New" });
	await sendChangeNotices();

	expect(recipients()).toEqual(["same@example.test"]);
});

test("a refused email is retried, but not forever", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna");
	await edit(id, { title: "New" });
	resend.failing = true;
	await sendChangeNotices();
	resend.failing = false;
	await sendChangeNotices();
	expect(resend.sent).toHaveLength(1);

	await edit(id, { title: "Newer" });
	resend.failing = true;
	for (let i = 0; i < 3; i++) await sendChangeNotices();
	resend.failing = false;
	await sendChangeNotices();
	expect(resend.sent).toHaveLength(1);
});

test("what the owner writes cannot add markup, and the notice stays private", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "anna");
	await edit(id, { title: '<a href="http://evil.test">Win</a>' });
	const visible = await (await call(getPollRoute, { id }, undefined, owner)).text();
	expect(visible).not.toContain("pendingNotice");
	await sendChangeNotices();

	expect(resend.sent[0].html).not.toContain("<a href=\"http://evil.test");
	expect(resend.sent[0].html).toContain("&#60;a href");
});
