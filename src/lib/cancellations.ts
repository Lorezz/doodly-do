import { deliverMail } from "./email";
import { describeOption, escapeHtml } from "./notices";
import { getRedisClient } from "./redis";
import { isActive, subscribersOf } from "./subscribers";
import type { StoredPoll } from "./visitor";

// The poll is gone by the time we write, so this holds all the email needs.
// It is removed once everyone was told, or after a day at the latest.
interface Cancellation {
	title: string;
	dates: string[];
	recipients: string[];
	failures: number;
}

export const CANCELLATION_PREFIX = "cancelled:";
const KEEP_SECONDS = 24 * 60 * 60;
const MAX_FAILURES = 3;

// Deletes a poll. With `notify`, also leaves the emails to send, and returns
// how many there are: none if the poll is over or nobody left an address.
export async function deletePoll(
	poll: StoredPoll,
	notify: boolean,
): Promise<number> {
	const recipients = notify && isActive(poll) ? subscribersOf(poll) : [];
	const transaction = getRedisClient()
		.multi()
		.del(`poll:${poll.id}`, `poll:${poll.id}:activity`);

	if (recipients.length > 0) {
		const cancellation: Cancellation = {
			title: poll.title,
			dates: poll.dateOptions.map(describeOption),
			recipients,
			failures: 0,
		};
		transaction.set(
			`${CANCELLATION_PREFIX}${poll.id}`,
			JSON.stringify(cancellation),
			"EX",
			KEEP_SECONDS,
		);
	}
	await transaction.exec();
	return recipients.length;
}

// Sends the emails left by a deleted poll. Refused ones stay for the next run.
export async function sendCancellation(id: string) {
	const redis = getRedisClient();
	const key = `${CANCELLATION_PREFIX}${id}`;
	const data = await redis.getdel(key);
	if (!data) return;

	const cancellation: Cancellation = JSON.parse(data);
	const subject = `Poll cancelled: ${cancellation.title}`.replace(/\s+/g, " ");
	const html = `
    <p>The poll "<strong>${escapeHtml(cancellation.title)}</strong>" was cancelled and is no longer available.</p>
    <p>These were the proposed dates:</p>
    <ul>${cancellation.dates.map((date) => `<li>${escapeHtml(date)}</li>`).join("")}</ul>
    <p><small>You get this email because this address was left on the poll. It has now been deleted.</small></p>`;

	const failed: string[] = [];
	for (const email of cancellation.recipients) {
		try {
			await deliverMail([email], subject, html);
		} catch (error) {
			console.error(`[Cancellation] Email for poll ${id} failed:`, error);
			failed.push(email);
		}
	}

	const failures = cancellation.failures + 1;
	if (failed.length > 0 && failures < MAX_FAILURES) {
		await redis.set(
			key,
			JSON.stringify({ ...cancellation, recipients: failed, failures }),
			"EX",
			KEEP_SECONDS,
		);
	}
}
