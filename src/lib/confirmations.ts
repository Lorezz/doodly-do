import { hash, newToken } from "./auth";
import { isBlocked, publicUrl, writeTo } from "./mailing";
import { escapeHtml } from "./notices";
import { changePoll, publishUpdate } from "./polls";
import { getRedisClient } from "./redis";
import { hasAddress, parseEmails } from "./subscribers";
import type { StoredPoll } from "./visitor";

// An address is only added to a poll after its owner opens the link we send.
// Until then it exists nowhere but in Redis, which forgets it with the link.

const LINK_TTL = 24 * 60 * 60; // 24 hours
const TRUST_TTL = 365 * 24 * 60 * 60; // 1 year

// Confirmation links reach people who may not have asked for them: these limits
// keep the app from being used to bother them
const ADDRESS_INTERVAL = 60; // seconds between links to one address
const ADDRESS_DAILY = 5;
const TOTAL_HOURLY = 50;

interface Confirmation {
	pollId: string;
	participantId?: string; // Missing for the notification emails of the poll
	email: string;
	visitor: string;
}

const linkKey = (token: string) => `confirm:${hash(token)}`;
// This browser already confirmed this address, so it need not do it again
const trustKey = (visitor: string, email: string) =>
	`email:trusted:${visitor}:${hash(email)}`;

async function under(limit: number, key: string, seconds: number) {
	const redis = getRedisClient();
	await redis.set(key, 0, "EX", seconds, "NX");
	return (await redis.incr(key)) <= limit;
}

// Says if this visitor may use an address without a link
export async function isTrusted(visitor: string, email: string) {
	const address = email.toLowerCase();
	return (
		(await getRedisClient().exists(trustKey(visitor, address))) === 1 &&
		!(await isBlocked(address))
	);
}

async function withinLimits(email: string) {
	const id = hash(email);
	return (
		(await under(1, `email:limit:minute:${id}`, ADDRESS_INTERVAL)) &&
		(await under(ADDRESS_DAILY, `email:limit:day:${id}`, 24 * 60 * 60)) &&
		(await under(TOTAL_HOURLY, "email:limit:total", 60 * 60))
	);
}

// Sends the link that will add an address to an entry or, without one, to the
// notification emails of the poll. Returns false if we cannot write to it now.
export async function requestConfirmation(
	poll: StoredPoll,
	entered: string,
	visitor: string,
	participantId?: string,
): Promise<boolean> {
	const email = entered.toLowerCase();
	if ((await isBlocked(email)) || !(await withinLimits(email))) return false;

	const token = newToken();
	const key = linkKey(token);
	const confirmation: Confirmation = {
		pollId: poll.id,
		participantId,
		email,
		visitor,
	};
	const pending = { link: key, expires: Date.now() + LINK_TTL * 1000 };
	const redis = getRedisClient();
	await redis.set(key, JSON.stringify(confirmation), "EX", LINK_TTL);
	await changePoll(poll.id, (poll) => {
		if (participantId) {
			// Replaces the previous link, which stops working
			const participant = poll.participants.find((p) => p.id === participantId);
			if (participant) participant.pendingEmail = pending;
		} else {
			poll.pendingNotifications = [...(poll.pendingNotifications ?? []), pending];
		}
	});

	const url = publicUrl("/confirm-email");
	url.searchParams.set("token", token);
	const title = escapeHtml(poll.title.slice(0, 100));
	try {
		return await writeTo(
			email,
			"Confirm your email",
			`
    <p>This address was left on the poll "<strong>${title}</strong>" to receive updates about it.</p>
    <p><a href="${url.href}">Confirm your email</a></p>
    <p>The link expires in 24 hours. If it was not you, ignore this email: you will not hear from this poll.</p>`,
		);
	} catch (error) {
		console.error("[Confirmation] Link not sent:", error);
		await redis.del(key);
		await changePoll(poll.id, (poll) => forgetLink(poll, key));
		return false;
	}
}

function forgetLink(poll: StoredPoll, link: string) {
	poll.pendingNotifications = poll.pendingNotifications?.filter(
		(pending) => pending.link !== link,
	);
	for (const participant of poll.participants) {
		if (participant.pendingEmail?.link === link) delete participant.pendingEmail;
	}
}

export async function readConfirmation(
	token: string,
): Promise<Confirmation | null> {
	const data = token && (await getRedisClient().get(linkKey(token)));
	return data ? JSON.parse(data) : null;
}

// Adds the address of a link to the poll. Opening the link twice is fine.
// Returns null if the link expired, was replaced, or its entry is gone.
export async function confirmEmail(token: string): Promise<StoredPoll | null> {
	const confirmation = await readConfirmation(token);
	if (!confirmation) return null;
	const { pollId, participantId, email, visitor } = confirmation;
	const link = linkKey(token);

	const redis = getRedisClient();
	if (!(await redis.exists(`poll:${pollId}`))) return null;

	let done = false;
	const poll = await changePoll(pollId, (poll) => {
		const participant = poll.participants.find((p) => p.id === participantId);
		const waiting = participantId
			? participant?.pendingEmail?.link === link
			: poll.pendingNotifications?.some((pending) => pending.link === link);
		const current = participantId
			? participant?.email
			: poll.notificationEmails;

		if (waiting) {
			if (participant) {
				participant.email = email;
			} else if (!hasAddress(current, email)) {
				poll.notificationEmails = [...parseEmails(current), email].join("; ");
			}
			forgetLink(poll, link);
		}
		done = waiting || hasAddress(current, email);
	});
	if (!done) return null;

	await redis.set(trustKey(visitor, email), "1", "EX", TRUST_TTL);
	await publishUpdate(pollId, "email_confirmed");
	return poll;
}
