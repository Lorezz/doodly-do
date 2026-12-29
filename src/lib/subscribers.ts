import type { Poll } from "../store/pollStore";

// Used by the server and by the page: keep it free of server-only imports

const DAY_MS = 24 * 60 * 60 * 1000;

// An address waiting for confirmation: which one is only known to its link
export interface PendingEmail {
	link: string;
	expires: number;
}

interface Addresses {
	notificationEmails?: string;
	participants: { email?: string; pendingEmail?: PendingEmail }[];
	pendingNotifications?: PendingEmail[];
	pendingOwner?: PendingEmail;
}

export const parseEmails = (emails = "") =>
	emails
		.split(";")
		.map((email) => email.trim())
		.filter((email) => /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email));

// A poll is active until the end of its last proposed day
export const isActive = (poll: Pick<Poll, "dateOptions">) =>
	poll.dateOptions.some(({ date }) => Date.parse(date) + DAY_MS > Date.now());

// Every address on a poll: left with an answer, or to follow the activity. They
// can all be written to, since an address is only added once confirmed.
export function subscribersOf(poll: Addresses): string[] {
	const emails = [
		...poll.participants.flatMap(({ email }) => parseEmails(email)),
		...parseEmails(poll.notificationEmails),
	];
	return [...new Set(emails.map((email) => email.toLowerCase()))];
}

export const hasAddress = (emails: string | undefined, address: string) =>
	parseEmails(emails).some((e) => e.toLowerCase() === address.toLowerCase());

export function forgetExpiredLinks(poll: Addresses) {
	const waiting = ({ expires }: PendingEmail) => expires > Date.now();
	poll.pendingNotifications = poll.pendingNotifications?.filter(waiting);
	if (poll.pendingOwner && !waiting(poll.pendingOwner)) delete poll.pendingOwner;
	for (const participant of poll.participants) {
		if (participant.pendingEmail && !waiting(participant.pendingEmail)) {
			delete participant.pendingEmail;
		}
	}
}
