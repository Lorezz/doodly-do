import { afterEach, expect, spyOn, test } from "bun:test";
import { getRedisClient } from "../src/lib/redis";
import { GET } from "../src/pages/api/polls/[id]/events";
import { addParticipant, call, createPoll, deleteParticipant, removeTestPolls } from "./helpers";

afterEach(removeTestPolls);

// Opens the event stream of a poll and reads it one chunk at a time
async function listen(pollId: string) {
	const response = await call(GET, { id: pollId });
	const reader = (response.body as ReadableStream<Uint8Array>).getReader();
	const next = async () => new TextDecoder().decode((await reader.read()).value);
	return {
		response,
		next,
		nextEvent: async () => JSON.parse((await next()).replace(/^data: /, "")),
		close: () => reader.cancel(),
	};
}

const subscribers = async (pollId: string) =>
	Number((await getRedisClient().pubsub("NUMSUB", `poll:${pollId}:updates`))[1]);

test("the stream announces itself only once it is subscribed", async () => {
	const id = await createPoll();
	const stream = await listen(id);

	expect(stream.response.headers.get("content-type")).toBe("text/event-stream");
	expect(await stream.nextEvent()).toEqual({ type: "connected" });
	expect(await subscribers(id)).toBe(1);
	await stream.close();
});

test("every listener hears about added and removed participants", async () => {
	const id = await createPoll();
	const streams = [await listen(id), await listen(id)];
	for (const stream of streams) await stream.nextEvent();

	const participant = await addParticipant(id, "Anna", undefined, "");
	for (const stream of streams) {
		expect(await stream.nextEvent()).toMatchObject({ type: "participant_added", participantName: "Anna" });
	}
	await deleteParticipant(id, participant.id);
	for (const stream of streams) {
		expect(await stream.nextEvent()).toMatchObject({ type: "participant_deleted", participantName: "Anna" });
		await stream.close();
	}
});

test("events of other polls are not delivered", async () => {
	const [mine, other] = [await createPoll(), await createPoll()];
	const stream = await listen(mine);
	await stream.nextEvent();
	await addParticipant(other, "Stranger");
	await addParticipant(mine, "Anna");

	expect(await stream.nextEvent()).toMatchObject({ participantName: "Anna" });
	await stream.close();
});

test("closing the stream releases the Redis subscription", async () => {
	const id = await createPoll();
	const stream = await listen(id);
	await stream.nextEvent();
	await stream.close();

	for (let i = 0; i < 40 && (await subscribers(id)) > 0; i++) await Bun.sleep(25);
	expect(await subscribers(id)).toBe(0);
});

test("an idle stream sends keep-alive comments, so proxies do not cut it", async () => {
	const timer = spyOn(globalThis, "setInterval");
	try {
		const stream = await listen(await createPoll());
		await stream.nextEvent();
		const heartbeat = timer.mock.calls.find(([, ms]) => ms === 25_000);
		expect(heartbeat).toBeDefined();
		(heartbeat?.[0] as () => void)();
		expect(await stream.next()).toBe(": keep-alive\n\n");
		await stream.close();
	} finally {
		timer.mockRestore();
	}
});
