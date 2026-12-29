import type { AstroCookies } from "astro";
import type { DateOption } from "../store/pollStore";
import { peopleAvailable } from "./attendance";
import { getRedisClient } from "./redis";
import { isActive } from "./subscribers";
import { VISITOR_TTL, visitorHash, type StoredPoll } from "./visitor";

// The ids of the polls a browser created or answered
const listKey = (visitor: string) => `visitor:${visitor}:polls`;

export interface MyPoll {
	id: string;
	title: string;
	isOwner: boolean;
	isActive: boolean;
	answers: number;
	needsAnswer: boolean; // Dates were added after this visitor answered
	best: { options: DateOption[]; people: number }; // No options until somebody can make it
}

export async function rememberPoll(visitor: string, pollId: string) {
	await getRedisClient()
		.multi()
		.sadd(listKey(visitor), pollId)
		.expire(listKey(visitor), VISITOR_TTL)
		.exec();
}

function summarize(poll: StoredPoll, visitor: string): MyPoll {
	const counts = poll.dateOptions.map(({ id }) => peopleAvailable(poll, id));
	const people = Math.max(0, ...counts);
	const active = isActive(poll);
	return {
		id: poll.id,
		title: poll.title,
		isOwner: poll.ownerHash === visitor,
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

	const redis = getRedisClient();
	const ids = await redis.smembers(listKey(visitor));
	if (ids.length === 0) return [];

	const found = await redis.mget(ids.map((id) => `poll:${id}`));
	const gone = ids.filter((_, i) => !found[i]);
	if (gone.length > 0) await redis.srem(listKey(visitor), ...gone);

	return found
		.filter((data) => data !== null)
		.map((data): StoredPoll => JSON.parse(data))
		.filter(
			(poll) =>
				poll.ownerHash === visitor ||
				poll.participants.some(({ guestHash }) => guestHash === visitor),
		)
		.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
		.map((poll) => summarize(poll, visitor))
		.sort((a, b) => Number(b.isActive) - Number(a.isActive));
}
