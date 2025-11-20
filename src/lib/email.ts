import { Resend } from "resend";

export default async function sendMail(
	to: string[],
	subject: string,
	message: string,
) {
	const { data, error } = await new Resend(
		process.env.RESEND_API_KEY || "",
	).emails.send({
		from: "Doodley-Do by Lorezz <lorezz.me@gmail.com>",
		to,
		subject,
		html: `
    <div>
    <strong>New activity on your poll 🚀</strong>
    ${message}
    </div>`,
	});

	if (error) {
		return console.error({ error });
	}

	console.log({ data });
}
