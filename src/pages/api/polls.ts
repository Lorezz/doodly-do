import type { APIRoute } from "astro";
import { reload, setPollEmails } from "../../lib/addresses";
import { isAdmin, unauthorized } from "../../lib/auth";
import { rememberPoll } from "../../lib/myPolls";
import { errorResponse, readEmail, readNotificationEmails } from "../../lib/polls";
import { getRedisClient } from "../../lib/redis";
import {
	identifyVisitor,
	toVisiblePoll,
	type StoredPoll,
} from "../../lib/visitor";
import type { Poll } from "../../store/pollStore";

export const GET: APIRoute = async ({ cookies }) => {
	try {
		if (!(await isAdmin(cookies))) return unauthorized();

		const redis = getRedisClient();

		// Get all poll keys using SCAN pattern
		const keys: string[] = [];
		let cursor = "0";

		do {
			const [newCursor, scanKeys] = await redis.scan(
				cursor,
				"MATCH",
				"poll:*",
				"COUNT",
				100,
			);
			cursor = newCursor;
			keys.push(...scanKeys);
		} while (cursor !== "0");

		// Filter out the update channel keys (poll:*:updates)
		const pollKeys = keys.filter(
			(key) => !key.includes(":updates") && !key.includes(":activity"),
		);

		// Fetch all polls
		const polls: Poll[] = [];
		for (const key of pollKeys) {
			const pollData = await redis.get(key);
			if (pollData) {
				polls.push(await toVisiblePoll(cookies, JSON.parse(pollData)));
			}
		}

		// Sort by creation date (newest first)
		polls.sort(
			(a, b) =>
				new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
		);

		return new Response(JSON.stringify({ polls }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	} catch (error) {
		console.error("Error fetching polls:", error);
		return new Response(JSON.stringify({ error: "Failed to fetch polls" }), {
			status: 500,
			headers: { "Content-Type": "application/json" },
		});
	}
};

export const POST: APIRoute = async ({ request, cookies }) => {
	try {
		const redis = getRedisClient();
		const body = await request.json();

		const { title, description, dateOptions, notificationEmails } = body;

		if (!title || !dateOptions || dateOptions.length === 0) {
			return new Response(
				JSON.stringify({ error: "Title and date options are required" }),
				{ status: 400, headers: { "Content-Type": "application/json" } },
			);
		}

		const emails = {
			ownerEmail: readEmail(body.ownerEmail),
			notificationEmails: readNotificationEmails(notificationEmails),
		};
		const visitor = identifyVisitor(cookies);
		const pollId = crypto.randomUUID();
		const poll: StoredPoll = {
			id: pollId,
			title,
			description: description || "",
			dateOptions,
			participants: [],
			createdAt: new Date().toISOString(),
			ownerHash: visitor,
		};

		// Save poll to Redis with key pattern: poll:{id}
		await redis.set(`poll:${pollId}`, JSON.stringify(poll));
		await rememberPoll(visitor, pollId);

		const results = await setPollEmails(poll, emails, visitor);
		const visiblePoll = await toVisiblePoll(cookies, await reload(pollId));
		return new Response(JSON.stringify({ id: pollId, poll: visiblePoll, emails: results }), {
			status: 201,
			headers: { "Content-Type": "application/json" },
		});
	} catch (error) {
		return errorResponse(error, "Failed to create poll");
	}
};
