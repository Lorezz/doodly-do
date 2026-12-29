import type { AstroCookies } from "astro";
import type { DateOption } from "../store/pollStore";
import { peopleAvailable } from "./attendance";
import { hash } from "./auth";
import { getRedisClient } from "./redis";
import { isActive } from "./subscribers";
import {
	ownedBy,
	type StoredPoll,
	VISITOR_TTL,
	visitorHash,
} from "./visitor";

// The ids of the polls a browser created or answered
const listKey = (visitor: string) => `visitor:${visitor}:polls`;
// The ids of the polls whose owner confirmed an address
const addressKey = (email: string) =>
	`address:${hash(email.toLowerCase())}:polls`;

export interface MyPoll {
	id: string;
	title: string;
	isOwner: boolean;
	isActive: boolean;
	answers: number;
	needsAnswer: boolean; // Dates were added after this visitor answered
	best: { options: DateOption[]; people: number }; // No options until somebody can make it
}

const remember = (key: string, pollId: string) =>
	getRedisClient()
		.multi()
		.sadd(key, pollId)
		.expire(key, VISITOR_TTL)
		.exec();

export const rememberPoll = (visitor: string, pollId: string) =>
	remember(listKey(visitor), pollId);
export const rememberAddress = (email: string, pollId: string) =>
	remember(addressKey(email), pollId);

// Reads the polls of a list, dropping from it the ones that were deleted
async function readList(key: string): Promise<StoredPoll[]> {
	const redis = getRedisClient();
	const ids = await redis.smembers(key);
	if (ids.length === 0) return [];

	const found = await redis.mget(ids.map((id) => `poll:${id}`));
	const gone = ids.filter((_, i) => !found[i]);
	if (gone.length > 0) await redis.srem(key, ...gone);
	return found.filter((data) => data !== null).map((data) => JSON.parse(data));
}

// The address may have been changed since, so the polls have the last word
export const pollsOwnedBy = async (email: string) =>
	(await readList(addressKey(email))).filter(
		(poll) => poll.ownerEmail === email,
	);

function summarize(poll: StoredPoll, visitor: string): MyPoll {
	const counts = poll.dateOptions.map(({ id }) => peopleAvailable(poll, id));
	const people = Math.max(0, ...counts);
	const active = isActive(poll);
	return {
		id: poll.id,
		title: poll.title,
		isOwner: ownedBy(poll, visitor),
		isActive: active,
		answers: poll.participants.length,
		needsAnswer:
			active &&
			poll.participants.some(
				({ guestHash, availability }) =>
					guestHash === visitor &&
					poll.dateOptions.some(({ id }) => !Object.hasOwn(availability, id)),
			),
		best: {
			options: people
				? poll.dateOptions.filter((_, i) => counts[i] === people)
				: [],
			people,
		},
	};
}

// The polls this browser created or still has an entry in: active ones first,
// then the newest
export async function listMyPolls(cookies: AstroCookies): Promise<MyPoll[]> {
	const visitor = visitorHash(cookies);
	if (!visitor) return [];

	return (await readList(listKey(visitor)))
		.filter(
			(poll) =>
				ownedBy(poll, visitor) ||
				poll.participants.some(({ guestHash }) => guestHash === visitor),
		)
		.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
		.map((poll) => summarize(poll, visitor))
		.sort((a, b) => Number(b.isActive) - Number(a.isActive));
}
