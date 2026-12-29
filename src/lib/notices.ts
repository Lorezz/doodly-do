import { getSecret } from "astro:env/server";
import type { DateOption } from "../store/pollStore";
import { deliverMail } from "./email";
import { changePoll } from "./polls";
import type { StoredParticipant, StoredPoll } from "./visitor";

type PollDetails = Pick<StoredPoll, "title" | "description" | "dateOptions">;

// Kept inside the poll until the hourly run emails it
export interface PendingNotice {
	before: PollDetails; // As it was before the first change not notified yet
	participantIds: string[]; // Who has not seen the changes
	failures: number;
}

const MAX_FAILURES = 3;

export const escapeHtml = (value: string) =>
	value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export const parseEmails = (emails = "") =>
	emails
		.split(";")
		.map((email) => email.trim())
		.filter((email) => /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email));

const detailsOf = (poll: PollDetails): PollDetails => ({
	title: poll.title,
	description: poll.description,
	dateOptions: poll.dateOptions,
});

// Runs an edit of the poll, and notes down what participants should be told
export function editWithNotice(poll: StoredPoll, edit: () => void) {
	const before = structuredClone(detailsOf(poll));
	edit();
	if (describeChanges(before, poll).length === 0) return;

	poll.pendingNotice = {
		before: poll.pendingNotice?.before ?? before,
		participantIds: poll.participants
			.filter((participant) => parseEmails(participant.email).length > 0)
			.map((participant) => participant.id),
		failures: 0,
	};
}

// Who answers after a change has seen it already
export function skipNotice(poll: StoredPoll, participantId: string) {
	const notice = poll.pendingNotice;
	if (!notice) return;
	notice.participantIds = notice.participantIds.filter(
		(id) => id !== participantId,
	);
}

function describeOption({ date, time, location }: DateOption): string {
	const day = new Date(date).toLocaleDateString("en-US", {
		weekday: "short",
		month: "short",
		day: "numeric",
		year: "numeric",
		timeZone: "UTC",
	});
	return `${day}${time ? ` at ${time}` : ""}${location ? `, ${location}` : ""}`;
}

// Plain text, one line per change
export function describeChanges(before: PollDetails, after: PollDetails) {
	const changes: string[] = [];
	if (before.title !== after.title) {
		changes.push(`New title: ${after.title} (it was ${before.title})`);
	}
	if ((before.description || "") !== (after.description || "")) {
		changes.push(
			after.description
				? `New description: ${after.description}`
				: "The description was removed",
		);
	}
	// A new day or time gives an option a new id, so it shows as removed and added
	const old = new Map(before.dateOptions.map((o) => [o.id, o]));
	const current = new Set(after.dateOptions.map((o) => o.id));
	for (const option of before.dateOptions) {
		if (!current.has(option.id)) {
			changes.push(`Date removed: ${describeOption(option)}`);
		}
	}
	for (const option of after.dateOptions) {
		const previous = old.get(option.id);
		if (!previous) {
			changes.push(`Date added: ${describeOption(option)}`);
		} else if ((previous.location || "") !== (option.location || "")) {
			changes.push(`New place: ${describeOption(option)}`);
		}
	}
	return changes;
}

function noticeHtml(poll: StoredPoll, changes: string[], unanswered: boolean) {
	const base = getSecret("PUBLIC_URL") || "http://localhost:4321";
	const url = escapeHtml(new URL(`/poll/${poll.id}`, base).href);
	return `
    <p>The poll "<strong>${escapeHtml(poll.title)}</strong>" has changed since you answered:</p>
    <ul>${changes.map((change) => `<li>${escapeHtml(change)}</li>`).join("")}</ul>
    ${unanswered ? "<p><strong>Some dates still need your answer.</strong></p>" : ""}
    <p><a href="${url}">Open the poll</a></p>
    <p><small>You get this email because this address was left with an answer to the poll.</small></p>`;
}

// Emails participants about the changes made to one poll since the last run
export async function sendChangeNotice(id: string) {
	let taken: PendingNotice | undefined;
	// Taken out before sending: later changes start a notice of their own
	const poll = await changePoll(id, (poll) => {
		taken = poll.pendingNotice;
		delete poll.pendingNotice;
	});
	if (!taken) return;
	const notice = taken;

	const changes = describeChanges(notice.before, poll);
	if (changes.length === 0) return; // Changed back meanwhile

	// One email per address, even if it was left with several answers
	const recipients = new Map<string, StoredParticipant[]>();
	for (const participant of poll.participants) {
		if (!notice.participantIds.includes(participant.id)) continue;
		for (const email of parseEmails(participant.email)) {
			const address = email.toLowerCase();
			recipients.set(address, [...(recipients.get(address) ?? []), participant]);
		}
	}

	const subject = `The poll has changed: ${poll.title}`.replace(/\s+/g, " ");
	const failed = new Set<string>();
	for (const [email, participants] of recipients) {
		const unanswered = participants.some((participant) =>
			poll.dateOptions.some((o) => !Object.hasOwn(participant.availability, o.id)),
		);
		try {
			await deliverMail([email], subject, noticeHtml(poll, changes, unanswered));
		} catch (error) {
			console.error(`[Scheduler] Change notice for poll ${id} failed:`, error);
			for (const participant of participants) failed.add(participant.id);
		}
	}

	if (failed.size > 0 && notice.failures + 1 < MAX_FAILURES) {
		await changePoll(id, (poll) => {
			const newer = poll.pendingNotice?.participantIds ?? [];
			poll.pendingNotice = {
				before: notice.before,
				participantIds: [...new Set([...newer, ...failed])],
				failures: notice.failures + 1,
			};
		});
	}
}
