import type { EmailResults } from "../store/pollStore";
import {
	type AddressUses,
	isTrusted,
	requestConfirmation,
} from "./confirmations";
import { rememberAddress } from "./myPolls";
import { changePoll } from "./polls";
import { hasAddress, parseEmails } from "./subscribers";
import type { StoredPoll } from "./visitor";

const noResults = (): EmailResults => ({ added: [], sent: [], refused: [] });

async function sendLink(
	poll: StoredPoll,
	email: string,
	results: EmailResults,
	visitor: string,
	uses: AddressUses,
) {
	const sent = await requestConfirmation(poll, email, visitor, uses);
	(sent ? results.sent : results.refused).push(email);
}

// Handles the address entered with a new or edited entry, already saved without
// it. Emptying the field removes the address at once. A different address only
// takes the place of the current one when it is confirmed.
export async function setEntryEmail(
	poll: StoredPoll,
	participantId: string,
	email: string | undefined,
	visitor: string,
) {
	const results = noResults();
	const trusted = !!email && (await isTrusted(visitor, email));

	const saved = await changePoll(poll.id, (poll) => {
		results.added = [];
		const participant = poll.participants.find((p) => p.id === participantId);
		if (!participant) return;

		if (!email) {
			participant.email = undefined;
		} else if (hasAddress(participant.email, email)) {
			results.added = [email];
		} else if (trusted) {
			participant.email = email.toLowerCase();
			delete participant.pendingEmail;
			results.added = [email];
		}
	});
	if (email && results.added.length === 0) {
		await sendLink(saved, email, results, visitor, { participantId });
	}
	return results;
}

// Handles the addresses entered with a new or edited poll. The ones left out are
// removed at once, the new ones are added when confirmed. An address entered in
// both fields gets a single link.
export async function setPollEmails(
	poll: StoredPoll,
	entered: { ownerEmail?: string; notificationEmails?: string },
	visitor: string,
) {
	const results = noResults();
	const owner = entered.ownerEmail?.toLowerCase();
	const notified = parseEmails(entered.notificationEmails?.toLowerCase());
	const emails = [...new Set([...(owner ? [owner] : []), ...notified])];
	const trusted: string[] = [];
	for (const email of emails) {
		if (await isTrusted(visitor, email)) trusted.push(email);
	}

	const saved = await changePoll(poll.id, (poll) => {
		if (!owner) poll.ownerEmail = undefined;
		else if (trusted.includes(owner)) {
			poll.ownerEmail = owner;
			delete poll.pendingOwner;
		}
		poll.notificationEmails =
			notified
				.filter(
					(email) =>
						trusted.includes(email) || hasAddress(poll.notificationEmails, email),
				)
				.join("; ") || undefined;
	});
	if (saved.ownerEmail) await rememberAddress(saved.ownerEmail, poll.id);

	for (const email of emails) {
		const uses = {
			owner: email === owner && saved.ownerEmail !== email,
			notify:
				notified.includes(email) && !hasAddress(saved.notificationEmails, email),
		};
		if (!uses.owner && !uses.notify) results.added.push(email);
		else await sendLink(saved, email, results, visitor, uses);
	}
	return results;
}

// The poll as it is after the addresses were handled
export const reload = (id: string) => changePoll(id, () => {});
