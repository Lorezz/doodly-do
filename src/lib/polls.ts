import type { DateOption } from "../store/pollStore";
import { getRedisClient } from "./redis";
import { forgetExpiredLinks, parseEmails } from "./subscribers";
import type { StoredPoll } from "./visitor";

export const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});

// A request that cannot be carried out, with the answer to give
export class Refused extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

export function errorResponse(error: unknown, message: string) {
	if (error instanceof Refused) {
		return json({ error: error.message }, error.status);
	}
	console.error(`${message}:`, error);
	return json({ error: message }, 500);
}

const REPLACE_IF_UNCHANGED = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  redis.call("SET", KEYS[1], ARGV[2])
  return 1
end
return 0`;
const MAX_ATTEMPTS = 100;

// Reads a poll, changes it and saves it. If somebody else saved it meanwhile,
// starts again from their version, so simultaneous changes are never lost.
export async function changePoll(
	id: string | undefined,
	change: (poll: StoredPoll) => void | Promise<void>,
): Promise<StoredPoll> {
	const redis = getRedisClient();
	const key = `poll:${id}`;

	for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
		const before = await redis.get(key);
		if (!before) throw new Refused(404, "Poll not found");

		const poll: StoredPoll = JSON.parse(before);
		await change(poll);
		forgetExpiredLinks(poll);
		const after = JSON.stringify(poll);
		if (await redis.eval(REPLACE_IF_UNCHANGED, 1, key, before, after)) {
			return poll;
		}
	}
	throw new Error(`Poll ${id} is changing too often`);
}

// Tells the open pages of a poll what happened
export async function publishUpdate(
	id: string,
	type:
		| "participant_added"
		| "participant_updated"
		| "participant_deleted"
		| "poll_updated"
		| "email_confirmed",
	participantName?: string,
) {
	await getRedisClient().publish(
		`poll:${id}:updates`,
		JSON.stringify({
			type,
			participantName,
			timestamp: new Date().toISOString(),
		}),
	);
}

const text = (value: unknown) =>
	(typeof value === "string" && value.trim()) || undefined;

const MAX_NOTIFICATION_EMAILS = 5;

export function readNotificationEmails(value: unknown): string | undefined {
	const entered = (text(value) ?? "").split(";").filter((e) => e.trim());
	const emails = parseEmails(text(value));
	if (emails.length < entered.length) {
		throw new Refused(400, "Some notification emails are not valid");
	}
	if (emails.length > MAX_NOTIFICATION_EMAILS) {
		throw new Refused(
			400,
			`At most ${MAX_NOTIFICATION_EMAILS} notification emails are allowed`,
		);
	}
	return emails.join("; ") || undefined;
}

export function readEmail(value: unknown): string | undefined {
	const email = text(value);
	if (email && parseEmails(email)[0] !== email) {
		throw new Refused(400, "Enter one valid email address");
	}
	return email;
}

export interface EntryInput {
	name: string;
	availability: Record<string, boolean>;
	numPersons: number;
	note?: string;
	email?: string;
}

export function readEntry(body: Record<string, unknown>): EntryInput {
	const name = text(body?.name);
	if (!name || !body.availability || typeof body.availability !== "object") {
		throw new Refused(400, "Name and availability are required");
	}
	const email = readEmail(body.email);
	return {
		name,
		availability: body.availability as Record<string, boolean>,
		numPersons: Math.max(1, Math.floor(Number(body.numPersons)) || 1),
		note: text(body.note),
		email,
	};
}

// Answers about dates the poll does not have are dropped. Dates left out stay
// out: they show as unanswered.
export function answersFor(
	options: DateOption[],
	availability: Record<string, boolean>,
): Record<string, boolean> {
	return Object.fromEntries(
		options
			.filter(({ id }) => Object.hasOwn(availability, id))
			.map(({ id }) => [id, availability[id] === true]),
	);
}

export function readPollDetails(body: Record<string, unknown>) {
	const title = text(body?.title);
	const options = Array.isArray(body?.dateOptions) ? body.dateOptions : [];
	if (!title || options.length === 0) {
		throw new Refused(400, "Title and date options are required");
	}
	return {
		title,
		description: text(body.description) ?? "",
		ownerEmail: readEmail(body.ownerEmail),
		notificationEmails: readNotificationEmails(body.notificationEmails),
		dateOptions: options.map((option) => {
			const date = text(option?.date);
			if (!date || Number.isNaN(Date.parse(date))) {
				throw new Refused(400, "Every date option needs a valid date");
			}
			return {
				id: text(option.id),
				date,
				time: text(option.time),
				location: text(option.location),
			};
		}),
	};
}

// An option keeps its id, and so its answers, only while its day and time stay
// the same: people did not agree to any other moment.
export function applyPollDetails(
	poll: StoredPoll,
	details: ReturnType<typeof readPollDetails>,
) {
	const unclaimed = new Map(poll.dateOptions.map((o) => [o.id, o]));

	poll.title = details.title;
	poll.description = details.description;
	poll.dateOptions = details.dateOptions.map((option) => {
		const current = unclaimed.get(option.id ?? "");
		if (
			current &&
			current.date === option.date &&
			(current.time || undefined) === option.time
		) {
			unclaimed.delete(current.id);
			return { ...option, id: current.id };
		}
		return { ...option, id: crypto.randomUUID() };
	});
	for (const participant of poll.participants) {
		participant.availability = answersFor(
			poll.dateOptions,
			participant.availability,
		);
	}
}
