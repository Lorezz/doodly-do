import { expect, test } from "bun:test";
import { peopleAvailable } from "../src/lib/attendance";

const entry = (availability: Record<string, boolean>, numPersons?: number) => ({
	id: crypto.randomUUID(),
	name: "Test",
	availability,
	numPersons,
	isMine: false,
});

test("a date counts people, not entries", () => {
	const poll = {
		participants: [
			entry({ sat: true, sun: true }, 2),
			entry({ sat: true, sun: false }),
			entry({ sat: false }, 5), // Has not answered about Sunday
		],
	};

	expect(peopleAvailable(poll, "sat")).toBe(3);
	expect(peopleAvailable(poll, "sun")).toBe(2);
	expect(peopleAvailable(poll, "mon")).toBe(0);
});
