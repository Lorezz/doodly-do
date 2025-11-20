import { defineMiddleware } from "astro:middleware";
import { initScheduler } from "./lib/scheduler";

// Flag to ensure scheduler is only initialized once
let schedulerInitialized = false;

export const onRequest = defineMiddleware(async (context, next) => {
	// Initialize scheduler on first request
	if (!schedulerInitialized) {
		initScheduler();
		schedulerInitialized = true;
	}

	return next();
});
