import { hash, newToken } from "./auth";
import { withinLimits } from "./confirmations";
import { isBlocked, publicUrl, writeTo } from "./mailing";
import { pollsOwnedBy, rememberPoll } from "./myPolls";
import { changePoll, Refused } from "./polls";
import { getRedisClient } from "./redis";
import { parseEmails } from "./subscribers";

// Lets a browser we do not know manage the polls of whoever can read the mail of
// their owner's confirmed address.

const LINK_TTL = 15 * 60; // 15 minutes
const COOLDOWN = 15; // seconds between requests from one client
const MAX_BROWSERS = 10; // For each poll, besides the first one

const linkKey = (token: string) => `recover:link:${hash(token)}`;

// Emails a single-use link, only if the address owns some poll. The caller is
// never told whether it was, so nobody can find out who uses the app.
// Returns false if this client has to wait before asking again.
export async function requestRecovery(
	entered: string,
	ip: string,
): Promise<boolean> {
	const redis = getRedisClient();
	if (!(await redis.set(`recover:ip:${ip}`, "1", "EX", COOLDOWN, "NX"))) {
		return false;
	}

	const [email] = parseEmails(entered.toLowerCase());
	if (email) {
		// Not awaited: a slower response would reveal that the address is known
		sendLink(email).catch((error) =>
			console.error("[Recovery] Link not sent:", error),
		);
	}
	return true;
}

async function sendLink(email: string) {
	if ((await pollsOwnedBy(email)).length === 0) return;
	if ((await isBlocked(email)) || !(await withinLimits(email, "recover"))) return;

	const redis = getRedisClient();
	const token = newToken();
	const url = publicUrl("/my-polls");
	url.searchParams.set("token", token);
	await redis.set(linkKey(token), email, "EX", LINK_TTL);
	try {
		await writeTo(
			email,
			"Find your polls",
			`
    <p>Open this link on the device where you want to manage your polls:</p>
    <p><a href="${url.href}">Find your polls</a></p>
    <p>The link works once and expires in 15 minutes. Do not forward it: whoever opens it can change your polls. If you did not ask for it, ignore this email.</p>`,
		);
	} catch (error) {
		await redis.del(linkKey(token));
		throw error;
	}
}

// The address a link was made for, without using it up
export const readRecovery = async (token: string) =>
	token ? getRedisClient().get(linkKey(token)) : null;

const withBrowser = (browsers: string[] = [], visitor: string) =>
	[...browsers.filter((browser) => browser !== visitor), visitor].slice(-MAX_BROWSERS);

// Uses up a link, and makes the visitor an owner of the polls of its address.
// Returns how many there are, or null if the link is not valid.
export async function recover(
	token: string,
	visitor: string,
): Promise<number | null> {
	const email = token && (await getRedisClient().getdel(linkKey(token)));
	if (!email) return null;

	let found = 0;
	for (const { id } of await pollsOwnedBy(email)) {
		try {
			await changePoll(id, (poll) => {
				if (poll.ownerEmail === email && poll.ownerHash !== visitor) {
					poll.otherOwners = withBrowser(poll.otherOwners, visitor);
				}
			});
			await rememberPoll(visitor, id);
			found++;
		} catch (error) {
			if (!(error instanceof Refused)) throw error; // Deleted meanwhile
		}
	}
	return found;
}
