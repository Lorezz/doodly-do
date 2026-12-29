import { getSecret } from "astro:env/server";
import { Resend } from "resend";

const DEFAULT_FROM = "Doodley-Do by Lorezz <lorezz.me@gmail.com>";

const RATE_LIMIT_RETRIES = 5;

// Sends an email as is, and throws if the provider refuses it. The provider only
// takes a few emails per second, so when it says so we wait and try again.
export async function deliverMail(to: string[], subject: string, html: string) {
	const resend = new Resend(getSecret("RESEND_API_KEY") || "");
	const from = getSecret("EMAIL_FROM") || DEFAULT_FROM;

	for (let retries = 0; ; retries++) {
		const { data, error } = await resend.emails.send({ from, to, subject, html });
		if (!error) return data;

		if (error.name !== "rate_limit_exceeded" || retries >= RATE_LIMIT_RETRIES) {
			throw new Error(`Email not sent: ${error.message}`);
		}
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
}

export default async function sendMail(
	to: string[],
	subject: string,
	message: string,
) {
	const data = await deliverMail(
		to,
		subject,
		`
    <div>
    <strong>New activity on your poll 🚀</strong>
    ${message}
    </div>`,
	);
	console.log({ data });
}
