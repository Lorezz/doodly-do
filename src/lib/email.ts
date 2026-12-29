import { getSecret } from "astro:env/server";
import { Resend } from "resend";

const DEFAULT_FROM = "Doodley-Do by Lorezz <lorezz.me@gmail.com>";

// Sends an email as is, and throws if the provider refuses it
export async function deliverMail(to: string[], subject: string, html: string) {
	const { data, error } = await new Resend(
		getSecret("RESEND_API_KEY") || "",
	).emails.send({
		from: getSecret("EMAIL_FROM") || DEFAULT_FROM,
		to,
		subject,
		html,
	});

	if (error) {
		throw new Error(`Email not sent: ${error.message}`);
	}

	return data;
}

export default async function sendMail(
	to: string[],
	subject: string,
	message: string,
) {
	try {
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
	} catch (error) {
		console.error({ error });
	}
}
