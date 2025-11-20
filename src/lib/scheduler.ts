import cron from "node-cron";
import { getRedisClient } from "./redis";
import sendMail from "./email";
import type { Poll } from "../store/pollStore";
// import { config } from "dotenv";
// config();
// Track last notification time for each poll
const lastNotificationMap = new Map<string, number>();

// Cleanup polls older than 1 month
async function cleanupOldPolls() {
	console.log("[Scheduler] Running poll cleanup task...");

	try {
		const redis = getRedisClient();
		const oneMonthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000; // 30 days in milliseconds

		// Get all poll keys using SCAN
		const keys: string[] = [];
		let cursor = "0";

		do {
			const [newCursor, scanKeys] = await redis.scan(
				cursor,
				"MATCH",
				"poll:*",
				"COUNT",
				100,
			);
			cursor = newCursor;
			keys.push(...scanKeys);
		} while (cursor !== "0");

		// Filter out the update channel keys
		const pollKeys = keys.filter(
			(key) => !key.includes(":updates") && !key.includes(":activity"),
		);

		let deletedCount = 0;

		for (const key of pollKeys) {
			const pollData = await redis.get(key);
			if (pollData) {
				const poll: Poll = JSON.parse(pollData);
				const createdAt = new Date(poll.createdAt).getTime();

				if (createdAt < oneMonthAgo) {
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

// Send activity notifications to poll creators
async function sendActivityNotifications() {
	console.log("[Scheduler] Checking for poll activity...");

	try {
		const redis = getRedisClient();
		const now = Date.now();

		// Get all poll keys
		const keys: string[] = [];
		let cursor = "0";

		do {
			const [newCursor, scanKeys] = await redis.scan(
				cursor,
				"MATCH",
				"poll:*",
				"COUNT",
				100,
			);
			cursor = newCursor;
			keys.push(...scanKeys);
		} while (cursor !== "0");

		// Filter out the update channel keys
		const pollKeys = keys.filter(
			(key) => !key.includes(":updates") && !key.includes(":activity"),
		);

		for (const key of pollKeys) {
			const pollData = await redis.get(key);
			if (!pollData) continue;

			const poll: Poll = JSON.parse(pollData);

			// Skip if no notification emails
			if (!poll.notificationEmails) continue;

			// Get last activity timestamp for this poll
			const activityKey = `${key}:activity`;
			const lastActivity = await redis.get(activityKey);

			if (!lastActivity) continue;

			const lastActivityTime = Number.parseInt(lastActivity);
			const lastNotificationTime = lastNotificationMap.get(poll.id) || 0;

			// Check if there was activity since last notification
			// And if we haven't sent a notification in the last hour
			const oneHourAgo = now - 60 * 60 * 1000;

			if (
				lastActivityTime > lastNotificationTime &&
				lastNotificationTime < oneHourAgo
			) {
				// Send notification email
				const emails = poll.notificationEmails
					.split(";")
					.map((e) => e.trim())
					.filter((e) => e);
				const pollUrl = `${process.env.PUBLIC_URL || "http://localhost:4321"}/poll/${poll.id}`;

				try {
					await sendMail(
						emails,
						`Activity detected on poll: ${poll.title}`,
						`<p>There has been new activity on your poll "<strong>${poll.title}</strong>".</p>
             <p>You can check the new status at: <a href="${pollUrl}">${pollUrl}</a></p>
             <p>Current participants: ${poll.participants.length}</p>`,
					);

					// Update last notification time
					lastNotificationMap.set(poll.id, now);
					console.log(
						`[Scheduler] Sent activity notification for poll: ${poll.title}`,
					);
				} catch (error) {
					console.error(
						`[Scheduler] Error sending notification for poll ${poll.id}:`,
						error,
					);
				}
			}
		}

		console.log("[Scheduler] Activity check complete.");
	} catch (error) {
		console.error("[Scheduler] Error checking activity:", error);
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
	});

	console.log("[Scheduler] Scheduled tasks initialized:");
	console.log("  - Poll cleanup: Daily at midnight");
	console.log("  - Activity notifications: Every hour");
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
