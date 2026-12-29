import type { APIRoute, AstroCookies } from "astro";
import { getRedisClient } from "../src/lib/redis";
import { POST as createPollRoute } from "../src/pages/api/polls";
import { POST as addRoute } from "../src/pages/api/polls/[id]/participants";
import { DELETE as deleteRoute } from "../src/pages/api/polls/[id]/participants/[participantId]";
import type { StoredPoll } from "../src/lib/visitor";
import type { Participant } from "../src/store/pollStore";

const createdPolls: string[] = [];

// The cookies of one browser, with the part of Astro's cookie API the app uses
export class Browser {
	jar = new Map<string, string>();
	cookies = {
		get: (name: string) =>
			this.jar.has(name) ? { value: this.jar.get(name) } : undefined,
		set: (name: string, value: string) => void this.jar.set(name, value),
		delete: (name: string) => void this.jar.delete(name),
	} as unknown as AstroCookies;
}

// Used when a test does not care about who is asking
const anyone = new Browser();

// Calls an API route the way Astro does, with only the context the routes use
export async function call(
	route: APIRoute,
	params: Record<string, string>,
	body?: unknown,
	browser = anyone,
	query = "",
): Promise<Response> {
	const request = new Request(`http://app.test/${query}`, {
		method: "POST",
		body: JSON.stringify(body ?? {}),
	});
	const { cookies } = browser;
	return (await route({ params, request, cookies } as never)) as Response;
}

export async function createPoll(
	notificationEmails?: string,
	browser?: Browser,
): Promise<string> {
	const response = await call(createPollRoute, {}, {
		title: "Test poll",
		dateOptions: [{ id: "d1", date: "2030-01-01" }],
		notificationEmails,
	}, browser);
	const { id } = await response.json();
	createdPolls.push(id);
	return id;
}

// Stores a poll directly, to choose its creation date. Days are relative to today.
export async function storePoll(
	createdDaysAgo: number,
	dates: (number | string)[],
): Promise<string> {
	const day = (offset: number) =>
		new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString();
	const id = crypto.randomUUID();
	const poll: StoredPoll = {
		id,
		title: "Stored poll",
		dateOptions: dates.map((date, i) => ({
			id: `d${i}`,
			date: typeof date === "number" ? day(date).slice(0, 10) : date,
		})),
		participants: [],
		createdAt: day(-createdDaysAgo),
	};
	await getRedisClient().set(`poll:${id}`, JSON.stringify(poll));
	await getRedisClient().set(`poll:${id}:activity`, "1");
	createdPolls.push(id);
	return id;
}

export async function addParticipant(
	pollId: string,
	name: string,
	browser?: Browser,
	email = `${name}@example.test`,
): Promise<Participant> {
	const response = await call(addRoute, { id: pollId }, {
		name,
		email,
		availability: { d1: true },
	}, browser);
	return (await response.json()).participant;
}

export const deleteParticipant = (
	pollId: string,
	participantId: string,
	browser?: Browser,
) => call(deleteRoute, { id: pollId, participantId }, undefined, browser);

export async function removeTestPolls() {
	for (const id of createdPolls.splice(0)) {
		await getRedisClient().del(`poll:${id}`, `poll:${id}:activity`);
	}
}
