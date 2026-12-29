import type { AstroCookies } from "astro";
import type { Participant, Poll } from "../store/pollStore";
import type { PendingNotice } from "./notices";
import { cookieOptions, hash, isAdmin, newToken } from "./auth";

// Recognizes the browser that created a poll or an entry, without accounts.
// The secret lives in a cookie that page scripts cannot read; Redis has its hash.
const VISITOR_COOKIE = "dodlydo-visitor";
const VISITOR_TTL = 365 * 24 * 60 * 60; // 1 year

// Entries added before the visitor cookie existed hold this cookie's value
const LEGACY_GUEST_COOKIE = "dodlydo-guest";

export interface StoredParticipant
	extends Omit<Participant, "isMine"> {
	guestHash?: string;
	guestId?: string; // Legacy entries only
}

export interface StoredPoll extends Omit<Poll, "participants" | "canManage"> {
	participants: StoredParticipant[];
	ownerHash?: string; // Missing in polls created before owners existed
	pendingNotice?: PendingNotice;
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

export async function canManage(
	cookies: AstroCookies,
	poll: StoredPoll,
): Promise<boolean> {
	const secret = cookies.get(VISITOR_COOKIE)?.value;
	if (secret && poll.ownerHash === hash(secret)) return true;
	return isAdmin(cookies);
}

export function isMine(
	cookies: AstroCookies,
	participant: StoredParticipant,
): boolean {
	if (participant.guestHash) {
		const secret = cookies.get(VISITOR_COOKIE)?.value;
		return !!secret && participant.guestHash === hash(secret);
	}
	const guestId = cookies.get(LEGACY_GUEST_COOKIE)?.value;
	return !!guestId && participant.guestId === guestId;
}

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
				isMine: mine,
			};
		}),
	};
}
