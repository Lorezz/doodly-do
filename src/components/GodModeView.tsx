import { useEffect, useRef, useState } from "react";
import { isActive } from "../lib/subscribers";
import type { Poll } from "../store/pollStore";
import DeletePollDialog from "./DeletePollDialog";

const LOGIN = "/god-mode-on/login";

// Calls the API, going back to the login page when the session is over
async function request(url: string, options?: RequestInit) {
	const response = await fetch(url, options);
	if (response.status === 401) {
		window.location.href = LOGIN;
		throw new Error("Your session has expired");
	}
	if (!response.ok) throw new Error(`The server answered ${response.status}`);
	return response.json();
}

const plural = (count: number, one: string, many = `${one}s`) =>
	`${count} ${count === 1 ? one : many}`;

const formatDate = (date: string) =>
	new Date(date).toLocaleString("en-US", {
		dateStyle: "medium",
		timeStyle: "short",
	});

export default function GodModeView() {
	const [polls, setPolls] = useState<Poll[] | null>(null); // null until loaded
	const [isLoading, setIsLoading] = useState(true);
	const [status, setStatus] = useState("");
	const [error, setError] = useState("");
	const [search, setSearch] = useState("");
	const [toDelete, setToDelete] = useState<Poll | null>(null);
	const listHeading = useRef<HTMLHeadingElement>(null);
	const focusList = useRef(false);

	const fetchPolls = async (done = "") => {
		setIsLoading(true);
		setError("");
		setStatus("Loading polls...");
		try {
			const { polls } = await request("/api/polls");
			setPolls(polls);
			setStatus(done);
		} catch (error) {
			console.error("Failed to load the polls:", error);
			setStatus("");
			setError("The polls could not be loaded. Check your connection and press Refresh.");
		} finally {
			setIsLoading(false);
		}
	};

	useEffect(() => {
		fetchPolls();
	}, []);

	const handleDelete = async (poll: Poll, notify: boolean) => {
		setError("");
		try {
			const { notified } = await request(
				`/api/polls/${poll.id}${notify ? "?notify=true" : ""}`,
				{ method: "DELETE" },
			);
			setPolls((polls) => polls?.filter(({ id }) => id !== poll.id) ?? null);
			setStatus(
				`"${poll.title}" was deleted.${notified > 0 ? ` ${plural(notified, "person", "people")} will be told by email.` : ""}`,
			);
			focusList.current = true;
		} catch (error) {
			console.error("Failed to delete a poll:", error);
			setStatus("");
			setError(`"${poll.title}" could not be deleted. Try again.`);
		}
	};

	const closeDialog = () => {
		setToDelete(null);
		// The button that opened the dialog is gone with its poll
		if (focusList.current) listHeading.current?.focus();
		focusList.current = false;
	};

	const query = search.trim().toLowerCase();
	const shown = (polls ?? []).filter(({ title, description }) =>
		`${title} ${description ?? ""}`.toLowerCase().includes(query),
	);
	const activeCount = polls?.filter(isActive).length ?? 0;

	const handleSearch = (value: string) => {
		setSearch(value);
		setStatus("");
	};

	return (
		<div className="w-full max-w-5xl mx-auto space-y-6">
			<div className="flex flex-wrap items-start justify-between gap-4">
				<div>
					<h1 className="text-4xl font-bold">God Mode</h1>
					{polls && (
						<p className="mt-2 text-base-content/80">
							{plural(polls.length, "poll")}: {activeCount} active,{" "}
							{polls.length - activeCount} past
						</p>
					)}
				</div>
				<div className="flex gap-2">
					{/* Not disabled while loading, or it would lose the focus */}
					<button
						type="button"
						aria-disabled={isLoading}
						onClick={() => !isLoading && fetchPolls("The list is up to date.")}
						className="btn btn-primary"
					>
						Refresh
					</button>
					<form method="POST" action="/api/auth/logout">
						<button type="submit" className="btn btn-outline">
							Log out
						</button>
					</form>
				</div>
			</div>

			{/* Always in the page, so that screen readers announce what changes in it */}
			<p role="status" className="min-h-6">
				{status}
			</p>
			{error && (
				<div role="alert" className="alert alert-error wrap-anywhere">
					{error}
				</div>
			)}

			{polls && (
				<section aria-labelledby="polls-title" className="space-y-4">
					<div className="flex flex-wrap items-end justify-between gap-4">
						<h2
							id="polls-title"
							ref={listHeading}
							tabIndex={-1}
							className="text-2xl font-bold"
						>
							All polls
						</h2>
						{polls.length > 0 && (
							<label className="block w-full sm:w-80">
								<span className="font-semibold">Search by title or description</span>
								<input
									type="search"
									value={search}
									onChange={(e) => handleSearch(e.target.value)}
									className="input w-full mt-1"
								/>
							</label>
						)}
					</div>

					<p role="status" className={query ? "" : "sr-only"}>
						{query && `${plural(shown.length, "poll")} found`}
					</p>
					{polls.length === 0 && <p>There are no polls yet.</p>}

					{shown.length > 0 && (
						<ul className="rounded-box bg-base-100 divide-y divide-base-300">
							{shown.map((poll) => (
								<li
									key={poll.id}
									data-poll={poll.id}
									className="flex flex-wrap items-center justify-between gap-4 p-4 sm:px-6"
								>
									<div className="min-w-0 basis-60 grow">
										<h3 className="text-lg font-semibold wrap-anywhere">
											<a
												href={`/poll/${poll.id}`}
												className="link text-primary-ink"
											>
												{poll.title}
											</a>
										</h3>
										{poll.description && (
											<p className="line-clamp-2 wrap-anywhere">
												{poll.description}
											</p>
										)}
										<p className="mt-1 text-sm text-base-content/80">
											{isActive(poll) ? "Active" : "Past"} ·{" "}
											{plural(poll.dateOptions.length, "date")} ·{" "}
											{plural(poll.participants.length, "answer")} · Created{" "}
											{formatDate(poll.createdAt)}
										</p>
									</div>
									<button
										type="button"
										aria-label={`Delete ${poll.title}`}
										onClick={() => setToDelete(poll)}
										className="btn btn-outline btn-error"
									>
										Delete
									</button>
								</li>
							))}
						</ul>
					)}
				</section>
			)}

			{toDelete && (
				<DeletePollDialog
					poll={toDelete}
					onDelete={(notify) => handleDelete(toDelete, notify)}
					onClose={closeDialog}
				/>
			)}
		</div>
	);
}
