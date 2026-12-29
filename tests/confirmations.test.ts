import { afterEach, beforeEach, expect, test } from "bun:test";
import { confirmEmail } from "../src/lib/confirmations";
import { block, readUnsubscribeToken, unblock } from "../src/lib/mailing";
import { getRedisClient } from "../src/lib/redis";
import { sendActivityNotifications, sendChangeNotices } from "../src/lib/scheduler";
import { POST as createRoute } from "../src/pages/api/polls";
import { DELETE as deletePollRoute, GET as getPollRoute, PATCH as editPollRoute } from "../src/pages/api/polls/[id]";
import { POST as voteRoute } from "../src/pages/api/polls/[id]/participants";
import { PATCH as editEntryRoute } from "../src/pages/api/polls/[id]/participants/[participantId]";
import { addParticipant, Browser, call, createPoll, deleteParticipant, forgetAddresses, openConfirmationLinks, removeTestPolls, track } from "./helpers";
import { resend } from "./setup";

beforeEach(async () => {
	resend.sent = [];
	resend.failing = false;
	await forgetAddresses();
});
afterEach(removeTestPolls);

const EMAIL = "anna@example.test";
const owner = new Browser();
const entry = (email?: string) => ({ name: "Anna", availability: { d1: true }, email });
const vote = async (id: string, email: string, browser: Browser) =>
	(await call(voteRoute, { id }, entry(email), browser)).json();
const editVote = async (id: string, participantId: string, email: string | undefined, browser: Browser) =>
	(await call(editEntryRoute, { id, participantId }, entry(email), browser)).json();
const rename = (id: string, title: string) =>
	call(editPollRoute, { id }, { title, dateOptions: [{ id: "d1", date: "2030-01-01" }] }, owner);
const tokenIn = (html: string) => /confirm-email\?token=([\w-]+)/.exec(html)?.[1] ?? "";
const stored = async (id: string) => JSON.parse((await getRedisClient().get(`poll:${id}`)) ?? "");
const viewEntry = async (id: string, browser: Browser) =>
	(await (await call(getPollRoute, { id }, undefined, browser)).json()).participants[0];
// What Redis does by itself after 24 hours
async function expireLinks() {
	const keys = await getRedisClient().keys("confirm:*");
	if (keys.length > 0) await getRedisClient().del(...keys);
}

test("the vote counts at once, but its address gets only the link until confirmed", async () => {
	const id = await createPoll(undefined, owner);
	const voter = new Browser();
	const { participant, emails } = await vote(id, EMAIL, voter);
	expect(participant).toMatchObject({ availability: { d1: true }, emailPending: true });
	expect(emails).toEqual({ added: [], sent: [EMAIL], refused: [] });
	expect(JSON.stringify(await stored(id))).not.toContain(EMAIL);
	expect(resend.confirmations.map((mail) => mail.to)).toEqual([[EMAIL]]);

	await rename(id, "Changed");
	await sendChangeNotices();
	expect(resend.sent).toHaveLength(0);

	await openConfirmationLinks();
	expect(await viewEntry(id, voter)).toMatchObject({ email: EMAIL, emailPending: false });
	await rename(id, "Changed again");
	await sendChangeNotices();
	expect(resend.sent.map((mail) => mail.to)).toEqual([[EMAIL]]);
});

test("an unconfirmed address is not told about a deletion", async () => {
	const id = await createPoll(undefined, owner);
	await vote(id, EMAIL, new Browser());
	const response = await call(deletePollRoute, { id }, undefined, owner, "?notify=true");

	expect(await response.json()).toMatchObject({ notified: 0 });
});

test("activity emails wait for confirmation too", async () => {
	const response = await call(createRoute, {}, {
		title: "Test poll", dateOptions: [{ id: "d1", date: "2030-01-01" }], notificationEmails: "me@example.test",
	}, owner);
	const { id, poll } = await response.json();
	track(id);
	expect(poll.pendingNotificationCount).toBe(1);
	expect(JSON.stringify(await stored(id))).not.toContain("me@example.test");

	const links = resend.confirmations.splice(0);
	await addParticipant(id, "marco", undefined, "");
	await sendActivityNotifications();
	expect(resend.sent).toHaveLength(0);

	// Not lost: it goes out once the address is confirmed
	await confirmEmail(tokenIn(links[0].html));
	await sendActivityNotifications();
	expect(resend.sent.map((mail) => mail.to)).toEqual([["me@example.test"]]);
});

test("an expired link adds nothing, and the address can be entered again", async () => {
	const voter = new Browser();
	const id = await createPoll(undefined, owner);
	const { participant } = await vote(id, EMAIL, voter);
	const oldToken = tokenIn(resend.confirmations.splice(0)[0].html);
	await expireLinks();

	expect(await confirmEmail(oldToken)).toBeNull();
	expect(JSON.stringify(await stored(id))).not.toContain(EMAIL);

	await forgetAddresses(); // A day has passed for the limits as well
	await editVote(id, participant.id, EMAIL, voter);
	await openConfirmationLinks();
	expect(await viewEntry(id, voter)).toMatchObject({ email: EMAIL });
});

test("a link can be opened twice, but not after the address or the entry is gone", async () => {
	const voter = new Browser();
	const id = await createPoll(undefined, owner);
	const { participant } = await vote(id, EMAIL, voter);
	const token = tokenIn(resend.confirmations[0].html);
	expect(await confirmEmail(token)).not.toBeNull();
	expect(await confirmEmail(token)).not.toBeNull();

	await editVote(id, participant.id, undefined, voter);
	expect(JSON.stringify(await stored(id))).not.toContain(EMAIL);
	expect(await confirmEmail(token)).toBeNull();

	await deleteParticipant(id, participant.id, voter);
	expect(await confirmEmail(token)).toBeNull();
	expect(await confirmEmail("made-up")).toBeNull();
});

test("a new address replaces the old one only when confirmed", async () => {
	const voter = new Browser();
	const id = await createPoll(undefined, owner);
	const { id: entryId } = await addParticipant(id, "Anna", voter, EMAIL);
	await editVote(id, entryId, "new@example.test", voter);
	expect((await viewEntry(id, voter)).email).toBe(EMAIL);

	await openConfirmationLinks();
	expect((await viewEntry(id, voter)).email).toBe("new@example.test");
	expect(JSON.stringify(await stored(id))).not.toContain(EMAIL);
});

test("a corrected address cancels the link sent to the wrong one", async () => {
	const voter = new Browser();
	const id = await createPoll(undefined, owner);
	const { participant } = await vote(id, "wrong@example.test", voter);
	await editVote(id, participant.id, EMAIL, voter);
	const [wrong, right] = resend.confirmations.splice(0).map((mail) => tokenIn(mail.html));

	expect(await confirmEmail(wrong)).toBeNull();
	expect(await confirmEmail(right)).not.toBeNull();
	expect((await viewEntry(id, voter)).email).toBe(EMAIL);
});

test("editing the vote does not cancel a link still to be opened", async () => {
	const voter = new Browser();
	const id = await createPoll(undefined, owner);
	const { participant } = await vote(id, EMAIL, voter);
	await editVote(id, participant.id, undefined, voter);
	await openConfirmationLinks();

	expect((await viewEntry(id, voter)).email).toBe(EMAIL);
});

test("notification emails are kept, removed and added as the owner edits them", async () => {
	const id = await createPoll("a@example.test; b@example.test", owner);
	await call(editPollRoute, { id }, {
		title: "Test poll", dateOptions: [{ id: "d1", date: "2030-01-01" }], notificationEmails: "b@example.test; c@example.test",
	}, owner);
	expect((await stored(id)).notificationEmails).toBe("b@example.test");
	expect(resend.confirmations.map((mail) => mail.to)).toEqual([["c@example.test"]]);

	await openConfirmationLinks();
	expect((await stored(id)).notificationEmails).toBe("b@example.test; c@example.test");
});

test("a browser confirms the same address once, other browsers do not benefit", async () => {
	const voter = new Browser();
	await addParticipant(await createPoll(undefined, owner), "Anna", voter, EMAIL);
	const id = await createPoll(undefined, owner);

	expect((await vote(id, EMAIL, voter)).participant).toMatchObject({ email: EMAIL });
	expect(resend.confirmations).toHaveLength(0);
	const other = await createPoll(undefined, owner);
	expect((await vote(other, EMAIL, new Browser())).participant.email).toBeUndefined();
});

test("links to one address are limited, and the vote is saved anyway", async () => {
	const [first, second] = [await createPoll(undefined, owner), await createPoll(undefined, owner)];
	await vote(first, EMAIL, new Browser());
	const { participant, emails } = await vote(second, EMAIL, new Browser());

	expect(resend.confirmations).toHaveLength(1);
	expect(participant.name).toBe("Anna");
	expect(emails.refused).toEqual([EMAIL]);
});

test("a link that cannot be sent does not leave an address behind", async () => {
	const id = await createPoll(undefined, owner);
	resend.failing = true;
	const { participant } = await vote(id, EMAIL, new Browser());

	expect(participant.emailPending).toBe(false);
	expect(await getRedisClient().keys("confirm:*")).toHaveLength(0);
});

test("malformed or too many addresses are refused", async () => {
	const id = await createPoll(undefined, owner);
	for (const email of ["nope", "a@example.test; b@example.test"]) {
		expect((await call(voteRoute, { id }, entry(email), new Browser())).status).toBe(400);
	}
	const many = Array.from({ length: 6 }, (_, i) => `u${i}@example.test`).join(";");
	const response = await call(createRoute, {}, {
		title: "Test poll", dateOptions: [{ id: "d1", date: "2030-01-01" }], notificationEmails: many,
	}, owner);
	expect(response.status).toBe(400);
	expect(resend.confirmations).toHaveLength(0);
});

test("who unsubscribes gets nothing more, until they allow it again", async () => {
	const id = await createPoll(undefined, owner);
	await addParticipant(id, "Anna", new Browser(), EMAIL);
	await rename(id, "Changed");
	await sendChangeNotices();
	const { html, headers } = resend.sent[0];
	const token = /unsubscribe\?token=([\w.-]+)/.exec(html)?.[1] ?? "";
	expect(headers?.["List-Unsubscribe"]).toContain(token);
	expect(await readUnsubscribeToken(token)).toBe(EMAIL);

	await block(EMAIL);
	await rename(id, "Changed again");
	await sendChangeNotices();
	await vote(await createPoll(undefined, owner), EMAIL, new Browser());
	expect(resend.sent).toHaveLength(1);
	expect(resend.confirmations).toHaveLength(0);

	await unblock(EMAIL);
	await rename(id, "Changed once more");
	await sendChangeNotices();
	expect(resend.sent).toHaveLength(2);
});

test("an unsubscribe link cannot be made for somebody else", async () => {
	const forged = `${Buffer.from("victim@example.test").toString("base64url")}.${"A".repeat(43)}`;
	for (const token of [forged, "", "x", "."]) {
		expect(await readUnsubscribeToken(token)).toBeNull();
	}
});
