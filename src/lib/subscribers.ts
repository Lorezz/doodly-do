import type { Poll } from "../store/pollStore";

// Used by the server and by the page: keep it free of server-only imports

const DAY_MS = 24 * 60 * 60 * 1000;

export const parseEmails = (emails = "") =>
	emails
		.split(";")
		.map((email) => email.trim())
		.filter((email) => /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email));

// A poll is active until the end of its last proposed day
export const isActive = (poll: Pick<Poll, "dateOptions">) =>
	poll.dateOptions.some(({ date }) => Date.parse(date) + DAY_MS > Date.now());

// Everyone who left an address: with an answer, or to follow the activity
export function subscribersOf(poll: {
	notificationEmails?: string;
	participants: { email?: string }[];
}): string[] {
	const emails = [
		...poll.participants.flatMap(({ email }) => parseEmails(email)),
		...parseEmails(poll.notificationEmails),
	];
	return [...new Set(emails.map((email) => email.toLowerCase()))];
}
