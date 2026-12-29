import type { Participant } from "../store/pollStore";

// How many people can make it on a date: an entry may be for more than one
export const peopleAvailable = (
	poll: { participants: Pick<Participant, "availability" | "numPersons">[] },
	dateOptionId: string,
): number =>
	poll.participants
		.filter(({ availability }) => availability[dateOptionId])
		.reduce((total, { numPersons }) => total + (numPersons || 1), 0);
