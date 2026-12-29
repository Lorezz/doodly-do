import type { EmailResults } from "../store/pollStore";
import { isTrusted, requestConfirmation } from "./confirmations";
import { changePoll } from "./polls";
import { hasAddress, parseEmails } from "./subscribers";
import type { StoredPoll } from "./visitor";

const noResults = (): EmailResults => ({ added: [], sent: [], refused: [] });

async function sendLinks(
	poll: StoredPoll,
	emails: string[],
	results: EmailResults,
	visitor: string,
	participantId?: string,
) {
	for (const email of emails) {
		const sent = await requestConfirmation(poll, email, visitor, participantId);
		(sent ? results.sent : results.refused).push(email);
	}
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
		await sendLinks(saved, [email], results, visitor, participantId);
	}
	return results;
}

// Handles the notification emails entered with a new or edited poll. The ones
// left out are removed at once, the new ones are added when confirmed.
export async function setNotificationEmails(
	poll: StoredPoll,
	entered: string | undefined,
	visitor: string,
) {
	const results = noResults();
	const emails = parseEmails(entered);
	const trusted: string[] = [];
	for (const email of emails) {
		if (await isTrusted(visitor, email)) trusted.push(email);
	}

	const saved = await changePoll(poll.id, (poll) => {
		results.added = emails.filter(
			(email) => trusted.includes(email) || hasAddress(poll.notificationEmails, email),
		);
		poll.notificationEmails = results.added.join("; ").toLowerCase() || undefined;
	});
	await sendLinks(
		saved,
		emails.filter((email) => !results.added.includes(email)),
		results,
		visitor,
	);
	return results;
}

// The poll as it is after the addresses were handled
export const reload = (id: string) => changePoll(id, () => {});
