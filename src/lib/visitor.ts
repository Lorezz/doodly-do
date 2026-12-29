import type { AstroCookies } from "astro";
import type { Participant, Poll } from "../store/pollStore";
import type { PendingNotice } from "./notices";
import { subscribersOf, type PendingEmail } from "./subscribers";
import { cookieOptions, hash, isAdmin, newToken } from "./auth";

// Recognizes the browser that created a poll or an entry, without accounts.
// The secret lives in a cookie that page scripts cannot read; Redis has its hash.
const VISITOR_COOKIE = "dodlydo-visitor";
export const VISITOR_TTL = 365 * 24 * 60 * 60; // 1 year

export interface StoredParticipant
	extends Omit<Participant, "isMine" | "emailPending"> {
	guestHash: string;
	pendingEmail?: PendingEmail;
}

export interface StoredPoll
	extends Omit<
		Poll,
		| "participants"
		| "canManage"
		| "pendingNotificationCount"
		| "ownerEmailPending"
		| "subscriberCount"
	> {
	participants: StoredParticipant[];
	ownerHash: string;
	otherOwners?: string[]; // Browsers let in later, through the email
	pendingOwner?: PendingEmail;
	pendingNotice?: PendingNotice;
	pendingNotifications?: PendingEmail[];
}

// The visitor's hash, if they have a cookie already
export function visitorHash(cookies: AstroCookies): string | undefined {
	const secret = cookies.get(VISITOR_COOKIE)?.value;
	return secret ? hash(secret) : undefined;
}

// Returns the visitor's hash, giving them a cookie if they have none
export function identifyVisitor(cookies: AstroCookies): string {
	const secret = cookies.get(VISITOR_COOKIE)?.value || newToken();
	cookies.set(VISITOR_COOKIE, secret, {
		...cookieOptions(),
		maxAge: VISITOR_TTL,
	});
	return hash(secret);
}

// Without a cookie there is no visitor, and nothing belongs to nobody
export const ownedBy = (poll: StoredPoll, visitor?: string) =>
	!!visitor &&
	(poll.ownerHash === visitor || !!poll.otherOwners?.includes(visitor));

export async function canManage(
	cookies: AstroCookies,
	poll: StoredPoll,
): Promise<boolean> {
	if (ownedBy(poll, visitorHash(cookies))) return true;
	return isAdmin(cookies);
}

export function isMine(
	cookies: AstroCookies,
	participant: StoredParticipant,
): boolean {
	const visitor = visitorHash(cookies);
	return !!visitor && participant.guestHash === visitor;
}

const isWaiting = (pending?: PendingEmail) =>
	!!pending && pending.expires > Date.now();

// What this visitor may see of a poll. Fields are listed one by one, so a new
// stored field stays private until it is added here. Emails are only for those
// who manage the poll, and for whoever entered them.
export async function toVisiblePoll(
	cookies: AstroCookies,
	poll: StoredPoll,
): Promise<Poll> {
	const manager = await canManage(cookies, poll);
	return {
		id: poll.id,
		title: poll.title,
		description: poll.description,
		dateOptions: poll.dateOptions,
		createdAt: poll.createdAt,
		notificationEmails: manager ? poll.notificationEmails : undefined,
		ownerEmail: manager ? poll.ownerEmail : undefined,
		ownerEmailPending: manager ? isWaiting(poll.pendingOwner) : undefined,
		pendingNotificationCount: manager
			? poll.pendingNotifications?.filter(isWaiting).length
			: undefined,
		subscriberCount: manager ? subscribersOf(poll).length : undefined,
		canManage: manager,
		participants: poll.participants.map((participant) => {
			const mine = isMine(cookies, participant);
			return {
				id: participant.id,
				name: participant.name,
				availability: participant.availability,
				numPersons: participant.numPersons,
				note: participant.note,
				email: manager || mine ? participant.email : undefined,
				emailPending: mine ? isWaiting(participant.pendingEmail) : undefined,
				isMine: mine,
			};
		}),
	};
}
