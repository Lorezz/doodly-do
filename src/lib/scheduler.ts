import cron from "node-cron";
import { getRedisClient } from "./redis";
import { CANCELLATION_PREFIX, sendCancellation } from "./cancellations";
import { publicUrl, writeTo } from "./mailing";
import { escapeHtml, sendChangeNotice } from "./notices";
import { parseEmails } from "./subscribers";
import type { StoredPoll } from "./visitor";
// import { config } from "dotenv";
// config();

const RETRY_PREFIX = "retry:";
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// A poll is over after its last proposed date, or after its creation if that is
// later (dates in the past, or not readable)
function pollEnd(poll: StoredPoll): number {
	const dates = poll.dateOptions
		.map((option) => Date.parse(option.date))
		.filter((time) => !Number.isNaN(time));
	return Math.max(Date.parse(poll.createdAt), ...dates);
}

async function scanKeys(pattern: string): Promise<string[]> {
	const redis = getRedisClient();
	const keys: string[] = [];
	let cursor = "0";

	do {
		const [newCursor, scanKeys] = await redis.scan(
			cursor,
			"MATCH",
			pattern,
			"COUNT",
			100,
		);
		cursor = newCursor;
		keys.push(...scanKeys);
	} while (cursor !== "0");

	return keys;
}

async function listPollKeys(): Promise<string[]> {
	// Filter out the update channel keys
	return (await scanKeys("poll:*")).filter(
		(key) => !key.includes(":updates") && !key.includes(":activity"),
	);
}

// Cleanup polls that ended more than 30 days ago
export async function cleanupOldPolls() {
	console.log("[Scheduler] Running poll cleanup task...");

	try {
		const redis = getRedisClient();
		const oldestAllowed = Date.now() - RETENTION_MS;

		const pollKeys = await listPollKeys();
		let deletedCount = 0;

		for (const key of pollKeys) {
			const pollData = await redis.get(key);
			if (pollData) {
				const poll: StoredPoll = JSON.parse(pollData);

				if (pollEnd(poll) < oldestAllowed) {
					// Delete poll and its activity tracking
					await redis.del(key);
					await redis.del(`${key}:activity`);
					deletedCount++;
					console.log(
						`[Scheduler] Deleted old poll: ${poll.title} (${poll.id})`,
					);
				}
			}
		}

		console.log(
			`[Scheduler] Cleanup complete. Deleted ${deletedCount} old polls.`,
		);
	} catch (error) {
		console.error("[Scheduler] Error during cleanup:", error);
	}
}

// Send activity notifications to poll creators. A poll's activity key marks
// activity not notified yet, and the hourly schedule limits how often we write.
export async function sendActivityNotifications() {
	console.log("[Scheduler] Checking for poll activity...");

	try {
		const redis = getRedisClient();
		const pollKeys = await listPollKeys();
		for (const key of pollKeys) {
			const pollData = await redis.get(key);
			if (!pollData) continue;

			const poll: StoredPoll = JSON.parse(pollData);

			// Skip if no notification emails
			const emails = parseEmails(poll.notificationEmails);
			if (emails.length === 0) continue;

			// Take the pending activity: anything newer sets the key again
			const activityKey = `${key}:activity`;
			const lastActivity = await redis.getdel(activityKey);

			if (!lastActivity) continue;

			// After a failure the key lists who is still to be told
			const recipients = lastActivity.startsWith(RETRY_PREFIX)
				? emails.filter((email) =>
						lastActivity.slice(RETRY_PREFIX.length).split(";").includes(email),
					)
				: emails;
			const pollUrl = publicUrl(`/poll/${poll.id}`).href;
			const failed: string[] = [];

			for (const email of recipients) {
				try {
					await writeTo(
						email,
						`Activity detected on poll: ${poll.title}`,
						`<strong>New activity on your poll 🚀</strong>
             <p>There has been new activity on your poll "<strong>${escapeHtml(poll.title)}</strong>".</p>
             <p>You can check the new status at: <a href="${pollUrl}">${pollUrl}</a></p>
             <p>Current participants: ${poll.participants.length}</p>`,
					);
				} catch (error) {
					failed.push(email);
					console.error(
						`[Scheduler] Error sending notification for poll ${poll.id}:`,
						error,
					);
				}
			}

			if (failed.length > 0) {
				// Put it back, so the next run tries again
				await redis.set(activityKey, RETRY_PREFIX + failed.join(";"), "NX");
			} else {
				console.log(
					`[Scheduler] Sent activity notification for poll: ${poll.title}`,
				);
			}
		}

		console.log("[Scheduler] Activity check complete.");
	} catch (error) {
		console.error("[Scheduler] Error checking activity:", error);
	}
}

// Tell participants who left an email that the owner changed their poll
export async function sendChangeNotices() {
	try {
		for (const key of await listPollKeys()) {
			const pollData = await getRedisClient().get(key);
			if (!pollData || !JSON.parse(pollData).pendingNotice) continue;

			const id = key.slice("poll:".length);
			try {
				await sendChangeNotice(id);
			} catch (error) {
				console.error(`[Scheduler] Change notice for poll ${id} failed:`, error);
			}
		}
		console.log("[Scheduler] Change notices complete.");
	} catch (error) {
		console.error("[Scheduler] Error sending change notices:", error);
	}
}

// Cancellations are emailed right away: this retries the ones that were refused
export async function retryCancellations() {
	try {
		for (const key of await scanKeys(`${CANCELLATION_PREFIX}*`)) {
			await sendCancellation(key.slice(CANCELLATION_PREFIX.length));
		}
	} catch (error) {
		console.error("[Scheduler] Error retrying cancellations:", error);
	}
}

// Initialize all scheduled tasks
export function initScheduler() {
	console.log("[Scheduler] Initializing scheduled tasks...");

	// Run cleanup daily at midnight (0 0 * * *)
	cron.schedule("0 0 * * *", () => {
		cleanupOldPolls();
	});

	// Check for activity and send notifications every hour (0 * * * *)
	cron.schedule("0 * * * *", () => {
		sendActivityNotifications();
		sendChangeNotices();
		retryCancellations();
	});

	console.log("[Scheduler] Scheduled tasks initialized:");
	console.log("  - Poll cleanup: Daily at midnight");
	console.log("  - Activity notifications and change notices: Every hour");
}

// Helper function to track activity (call this when participants are added/deleted)
export async function trackPollActivity(pollId: string) {
	try {
		const redis = getRedisClient();
		const now = Date.now();
		await redis.set(`poll:${pollId}:activity`, now.toString());
	} catch (error) {
		console.error(
			`[Scheduler] Error tracking activity for poll ${pollId}:`,
			error,
		);
	}
}
