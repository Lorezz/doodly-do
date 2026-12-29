import { createHash, randomBytes } from "node:crypto";
import type { AstroCookies } from "astro";
import { getSecret } from "astro:env/server";
import { deliverMail } from "./email";
import { getRedisClient } from "./redis";

const SESSION_COOKIE = "admin_session";
const LOGIN_TTL = 15 * 60; // 15 minutes
const LOGIN_COOLDOWN = 15; // seconds between requests, for one client and one address
const SESSION_TTL = 7 * 24 * 60 * 60; // 7 days

const COOLDOWN_KEY = "admin:login-cooldown";

// Only hashes are stored, so reading Redis does not give usable tokens
export const hash = (token: string) =>
	createHash("sha256").update(token).digest("hex");
const loginKey = (token: string) => `admin:login:${hash(token)}`;
const sessionKey = (token: string) => `admin:session:${hash(token)}`;
export const newToken = () => randomBytes(32).toString("base64url");

function requireSecret(name: string): string {
	const value = getSecret(name);
	if (!value) {
		throw new Error(`${name} environment variable is not set`);
	}
	return value;
}

export const cookieOptions = () => ({
	path: "/",
	httpOnly: true,
	sameSite: "lax" as const,
	secure: (getSecret("PUBLIC_URL") ?? "").startsWith("https://"),
});

// ADMIN_EMAIL holds one address, or several separated by commas
const normalize = (email: string) => email.trim().toLowerCase();
const adminEmails = () =>
	(getSecret("ADMIN_EMAIL") ?? "").split(",").map(normalize).filter(Boolean);
const isAdminEmail = (email: string | null) =>
	!!email && adminEmails().includes(email);

// Emails a single-use login link, only if the address is an administrator's.
// The caller is never told whether it was, so admin addresses cannot be guessed.
// `wait` is the number of seconds before this client can ask again.
export async function requestMagicLink(
	input: string,
	ip: string,
): Promise<{ accepted: boolean; wait: number }> {
	requireSecret("ADMIN_EMAIL");
	// Built from PUBLIC_URL, never from the request's Host header
	const link = new URL("/god-mode-on/verify", requireSecret("PUBLIC_URL"));

	const redis = getRedisClient();
	const ipKey = `${COOLDOWN_KEY}:ip:${ip}`;
	if (!(await redis.set(ipKey, "1", "EX", LOGIN_COOLDOWN, "NX"))) {
		return { accepted: false, wait: Math.max(1, await redis.ttl(ipKey)) };
	}

	const email = normalize(input);
	if (isAdminEmail(email)) {
		// Not awaited: a slower response would reveal that the address is valid
		sendLink(email, link).catch((error) =>
			console.error("[Auth] Could not send the login link:", error),
		);
	}

	return { accepted: true, wait: LOGIN_COOLDOWN };
}

// Behind a reverse proxy every connection comes from the proxy, which passes the
// real address in a header. CLIENT_IP_HEADER names it. It must only be set when
// the proxy always writes that header, or clients could choose their address.
export function clientIp(request: Request, connectionAddress: string): string {
	const header = getSecret("CLIENT_IP_HEADER");
	const value = header && request.headers.get(header);
	// In a list the last address is the one our proxy added
	return (value && value.split(",").at(-1)?.trim()) || connectionAddress;
}

async function sendLink(email: string, link: URL) {
	const redis = getRedisClient();
	// Repeated submissions cannot flood an inbox
	const emailKey = `${COOLDOWN_KEY}:email:${email}`;
	if (!(await redis.set(emailKey, "1", "EX", LOGIN_COOLDOWN, "NX"))) return;

	const token = newToken();
	link.searchParams.set("token", token);

	try {
		await redis.set(loginKey(token), email, "EX", LOGIN_TTL);
		await deliverMail(
			[email],
			"Your God Mode login link",
			`<p><a href="${link.href}">Log in to God Mode</a></p>
       <p>The link works once and expires in 15 minutes. If you did not request it, ignore this email.</p>`,
		);
	} catch (error) {
		await redis.del(loginKey(token));
		throw error;
	}
}

// Exchanges a login token for a session. The token is deleted as it is read.
export async function logIn(
	token: string,
	cookies: AstroCookies,
): Promise<boolean> {
	if (!token) return false;

	const redis = getRedisClient();
	const email = await redis.getdel(loginKey(token));
	// Checked again here, so removing an address from ADMIN_EMAIL revokes its links
	if (!email || !isAdminEmail(email)) return false;

	const session = newToken();
	await redis.set(sessionKey(session), email, "EX", SESSION_TTL);
	cookies.set(SESSION_COOKIE, session, {
		...cookieOptions(),
		maxAge: SESSION_TTL,
	});
	return true;
}

export async function isAdmin(cookies: AstroCookies): Promise<boolean> {
	const session = cookies.get(SESSION_COOKIE)?.value;
	if (!session) return false;

	// Checked against ADMIN_EMAIL, so removing an address revokes its sessions
	return isAdminEmail(await getRedisClient().get(sessionKey(session)));
}

export async function logOut(cookies: AstroCookies) {
	const session = cookies.get(SESSION_COOKIE)?.value;
	if (session) {
		await getRedisClient().del(sessionKey(session));
	}
	cookies.delete(SESSION_COOKIE, cookieOptions());
}

export const unauthorized = () =>
	new Response(JSON.stringify({ error: "Unauthorized" }), {
		status: 401,
		headers: { "Content-Type": "application/json" },
	});
