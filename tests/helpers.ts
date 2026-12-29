import type { APIRoute } from "astro";
import { getRedisClient } from "../src/lib/redis";
import { POST as createPollRoute } from "../src/pages/api/polls";
import { POST as addRoute } from "../src/pages/api/polls/[id]/participants";
import { DELETE as deleteRoute } from "../src/pages/api/polls/[id]/participants/[participantId]";
import type { Participant } from "../src/store/pollStore";

const createdPolls: string[] = [];

// Calls an API route the way Astro does, with only the context the routes use
export async function call(
	route: APIRoute,
	params: Record<string, string>,
	body?: unknown,
): Promise<Response> {
	const request = new Request("http://app.test/", {
		method: "POST",
		body: JSON.stringify(body ?? {}),
	});
	return (await route({ params, request } as never)) as Response;
}

export async function createPoll(notificationEmails?: string): Promise<string> {
	const response = await call(createPollRoute, {}, {
		title: "Test poll",
		dateOptions: [{ id: "d1", date: "2030-01-01" }],
		notificationEmails,
	});
	const { id } = await response.json();
	createdPolls.push(id);
	return id;
}

export async function addParticipant(
	pollId: string,
	name: string,
): Promise<Participant> {
	const response = await call(addRoute, { id: pollId }, {
		name,
		guestId: "guest",
		availability: { d1: true },
	});
	return (await response.json()).participant;
}

export const deleteParticipant = (pollId: string, participantId: string) =>
	call(deleteRoute, { id: pollId, participantId }, { guestId: "guest" });

export async function removeTestPolls() {
	for (const id of createdPolls.splice(0)) {
		await getRedisClient().del(`poll:${id}`, `poll:${id}:activity`);
	}
}
