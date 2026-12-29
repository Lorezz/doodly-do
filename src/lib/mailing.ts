import { createHmac, timingSafeEqual } from "node:crypto";
import { getSecret } from "astro:env/server";
import { hash, newToken } from "./auth";
import { deliverMail } from "./email";
import { getRedisClient } from "./redis";

// Every email to participants and poll owners goes through here, so each one has
// an unsubscribe link and nobody who used it is ever written to.

const SECRET_KEY = "secret:unsubscribe";
const normalize = (email: string) => email.trim().toLowerCase();
const blockKey = (email: string) => `email:blocked:${hash(normalize(email))}`;

export const publicUrl = (path: string) =>
	new URL(path, getSecret("PUBLIC_URL") || "http://localhost:4321");

export const isBlocked = async (email: string) =>
	(await getRedisClient().exists(blockKey(email))) === 1;
export const block = (email: string) =>
	getRedisClient().set(blockKey(email), "1");
export const unblock = (email: string) => getRedisClient().del(blockKey(email));

// The link holds the address and its signature, so it works for as long as the
// email is around, also after the poll is gone
async function sign(email: string): Promise<Buffer> {
	const redis = getRedisClient();
	await redis.set(SECRET_KEY, newToken(), "NX");
	const secret = (await redis.get(SECRET_KEY)) as string;
	return createHmac("sha256", secret).update(email).digest();
}

export async function unsubscribeToken(email: string): Promise<string> {
	const address = normalize(email);
	const signature = (await sign(address)).toString("base64url");
	return `${Buffer.from(address).toString("base64url")}.${signature}`;
}

// Returns the address a token was made for, or null if it is not genuine
export async function readUnsubscribeToken(
	token: string,
): Promise<string | null> {
	const [address = "", signature = ""] = token.split(".");
	const email = Buffer.from(address, "base64url").toString();
	const given = Buffer.from(signature, "base64url");
	const expected = await sign(email);
	return given.length === expected.length && timingSafeEqual(given, expected)
		? email
		: null;
}

// Returns false, without sending, if the address asked not to be written to
export async function writeTo(
	email: string,
	subject: string,
	html: string,
): Promise<boolean> {
	if (await isBlocked(email)) return false;

	const url = publicUrl("/unsubscribe");
	url.searchParams.set("token", await unsubscribeToken(email));
	await deliverMail(
		[email],
		subject.replace(/\s+/g, " "),
		`${html}
    <p><small><a href="${url.href}">Never receive emails from Doodly-Do again</a></small></p>`,
		{
			// Lets mail apps offer their own unsubscribe button
			"List-Unsubscribe": `<${url.href}>`,
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		},
	);
	return true;
}
