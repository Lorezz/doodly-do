// Runs before every test file. Bun loads .env on its own, so the real Redis and
// Resend settings are replaced here: tests never touch real data or send emails.
import { mock } from "bun:test";

export interface SentEmail {
	from: string;
	to: string[];
	subject: string;
	html: string;
	headers?: Record<string, string>;
}

// Confirmation links are kept apart, so tests can count the other emails
export const resend = {
	confirmations: [] as SentEmail[],
	sent: [] as SentEmail[],
	failing: false,
	rateLimited: 0,
};

const server = Bun.serve({
	port: 0,
	async fetch(request) {
		if (resend.rateLimited > 0) {
			resend.rateLimited--;
			return Response.json(
				{ name: "rate_limit_exceeded", message: "Too many requests", statusCode: 429 },
				{ status: 429 },
			);
		}
		if (resend.failing) {
			return Response.json(
				{ name: "validation_error", message: "domain not verified", statusCode: 403 },
				{ status: 403 },
			);
		}
		const email = (await request.json()) as SentEmail;
		const confirmation = email.subject === "Confirm your email";
		(confirmation ? resend.confirmations : resend.sent).push(email);
		return Response.json({ id: "test-email" });
	},
});
server.unref();

process.env.REDIS_URL =
	process.env.TEST_REDIS_URL || "redis://localhost:6379/15";
process.env.RESEND_BASE_URL = server.url.origin;
process.env.RESEND_API_KEY = "re_test";
process.env.EMAIL_FROM = "Test <test@example.test>";
process.env.ADMIN_EMAIL = "admin@example.test";
process.env.PUBLIC_URL = "http://app.test";

// Provided by Astro at build time, so it does not exist here
mock.module("astro:env/server", () => ({
	getSecret: (key: string) => process.env[key],
}));
