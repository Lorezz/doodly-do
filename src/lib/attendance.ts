import type { Poll } from "../store/pollStore";

// How many people can make it on a date: an entry may be for more than one
export const peopleAvailable = (
	poll: Pick<Poll, "participants">,
	dateOptionId: string,
): number =>
	poll.participants
		.filter(({ availability }) => availability[dateOptionId])
		.reduce((total, { numPersons }) => total + (numPersons || 1), 0);
