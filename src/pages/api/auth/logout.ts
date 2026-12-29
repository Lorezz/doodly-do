import type { APIRoute } from "astro";
import { logOut } from "../../../lib/auth";

export const POST: APIRoute = async ({ cookies, redirect }) => {
	await logOut(cookies);
	return redirect("/god-mode-on/login", 303);
};
