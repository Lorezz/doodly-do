import type { APIRoute, AstroCookies } from "astro";
import { confirmEmail } from "../src/lib/confirmations";
import { getRedisClient } from "../src/lib/redis";
import { POST as createPollRoute } from "../src/pages/api/polls";
import { POST as addRoute } from "../src/pages/api/polls/[id]/participants";
import { DELETE as deleteRoute } from "../src/pages/api/polls/[id]/participants/[participantId]";
import type { StoredPoll } from "../src/lib/visitor";
import type { Participant } from "../src/store/pollStore";
import { resend } from "./setup";

const createdPolls: string[] = [];

// Remembers a poll to delete at the end of the test
export const track = (id: string) => void createdPolls.push(id);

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

// Addresses given here are confirmed right away, through their link
export async function createPoll(
	notificationEmails?: string,
	browser?: Browser,
): Promise<string> {
	await forgetLimits();
	const response = await call(createPollRoute, {}, {
		title: "Test poll",
		dateOptions: [{ id: "d1", date: "2030-01-01" }],
		notificationEmails,
	}, browser);
	const { id } = await response.json();
	createdPolls.push(id);
	await openConfirmationLinks();
	return id;
}

// Forgets limits, links and preferences about addresses
export async function forgetAddresses() {
	const redis = getRedisClient();
	for (const pattern of ["email:*", "confirm:*"]) {
		const keys = await redis.keys(pattern);
		if (keys.length > 0) await redis.del(...keys);
	}
}

// Opens every confirmation link sent so far
export async function openConfirmationLinks() {
	for (const { html } of resend.confirmations.splice(0)) {
		await confirmEmail(/confirm-email\?token=([\w-]+)/.exec(html)?.[1] ?? "");
	}
}

export async function forgetLoginLimits() {
	const keys = await getRedisClient().keys("admin:login-cooldown:*");
	if (keys.length > 0) await getRedisClient().del(...keys);
}

async function forgetLimits() {
	const keys = await getRedisClient().keys("email:limit:*");
	if (keys.length > 0) await getRedisClient().del(...keys);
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
		ownerHash: "nobody",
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
	email = `${name.replace(/\W/g, "")}@example.test`,
): Promise<Participant> {
	await forgetLimits();
	const response = await call(addRoute, { id: pollId }, {
		name,
		email,
		availability: { d1: true },
	}, browser);
	const { participant } = await response.json();
	await openConfirmationLinks();
	return participant;
}

export const deleteParticipant = (
	pollId: string,
	participantId: string,
	browser?: Browser,
) => call(deleteRoute, { id: pollId, participantId }, undefined, browser);

export async function removeTestPolls() {
	await forgetAddresses();
	resend.confirmations = [];
	for (const pattern of ["visitor:*", "address:*"]) {
		const lists = await getRedisClient().keys(pattern);
		if (lists.length > 0) await getRedisClient().del(...lists);
	}
	for (const id of createdPolls.splice(0)) {
		await getRedisClient().del(`poll:${id}`, `poll:${id}:activity`);
	}
}
