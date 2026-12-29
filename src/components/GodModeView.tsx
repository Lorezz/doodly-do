import React, { useState, useEffect } from "react";
import type { Poll } from "../store/pollStore";

export default function GodModeView() {
	const [polls, setPolls] = useState<Poll[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [toast, setToast] = useState<{
		message: string;
		type: "success" | "error" | "info";
	} | null>(null);

	const showToast = (
		message: string,
		type: "success" | "error" | "info" = "info",
	) => {
		setToast({ message, type });
		setTimeout(() => setToast(null), 3000);
	};

	const fetchPolls = async () => {
		setIsLoading(true);
		try {
			const response = await fetch("/api/polls");
			if (response.status === 401) {
				window.location.href = "/god-mode-on/login";
				return;
			}
			if (!response.ok) {
				throw new Error("Failed to fetch polls");
			}
			const data = await response.json();
			console.log("data", data);
			setPolls(data.polls);
		} catch (error) {
			showToast(
				error instanceof Error ? error.message : "Failed to fetch polls",
				"error",
			);
		} finally {
			setIsLoading(false);
		}
	};

	useEffect(() => {
		fetchPolls();
	}, []);

	const handleDelete = async (pollId: string) => {
		if (
			!confirm(
				"Are you sure you want to delete this poll? This action cannot be undone.",
			)
		) {
			return;
		}

		try {
			const response = await fetch(`/api/polls/${pollId}`, {
				method: "DELETE",
			});
			if (response.status === 401) {
				window.location.href = "/god-mode-on/login";
				return;
			}

			if (!response.ok) {
				throw new Error("Failed to delete poll");
			}

			showToast("Poll deleted successfully", "success");
			// Refresh the list
			fetchPolls();
		} catch (error) {
			showToast(
				error instanceof Error ? error.message : "Failed to delete poll",
				"error",
			);
		}
	};

	const formatDate = (dateStr: string) => {
		const date = new Date(dateStr);
		return date.toLocaleString("en-US", {
			year: "numeric",
			month: "short",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});
	};

	if (isLoading) {
		return (
			<div className="card w-full max-w-7xl mx-auto bg-base-100 shadow-xl mt-8">
				<div className="card-body items-center text-center">
					<span className="loading loading-spinner loading-lg"></span>
					<p className="mt-4">Loading polls...</p>
				</div>
			</div>
		);
	}

	return (
		<div className="w-full max-w-7xl mx-auto space-y-6 p-6">
			{/* Toast Notification */}
			{toast && (
				<div className="toast toast-top toast-center z-50">
					<div
						className={`alert ${toast.type === "success" ? "alert-success" : toast.type === "error" ? "alert-error" : "alert-info"}`}
					>
						<span>{toast.message}</span>
					</div>
				</div>
			)}

			{/* Header */}
			<div className="card bg-base-100 shadow-xl">
				<div className="card-body">
					<h1 className="card-title text-4xl">God Mode</h1>
					<p className="text-base-content/70">
						Manage all polls in the system. Total polls: {polls.length}
					</p>
					<div className="flex gap-2">
						<button
							type="button"
							onClick={fetchPolls}
							className="btn btn-primary btn-sm"
						>
							Refresh
						</button>
						<form method="POST" action="/api/auth/logout">
							<button type="submit" className="btn btn-ghost btn-sm">
								Log out
							</button>
						</form>
					</div>
				</div>
			</div>

			{/* Polls Table */}
			<div className="card bg-base-100 shadow-xl overflow-x-auto">
				<div className="card-body">
					<h2 className="card-title text-2xl mb-4">All Polls</h2>
					{polls.length === 0 ? (
						<div className="text-center text-base-content/50 italic py-8">
							No polls found in the system.
						</div>
					) : (
						<div className="overflow-x-auto">
							<table className="table table-zebra">
								<thead>
									<tr>
										<th>Title</th>
										<th>Description</th>
										<th>Created At</th>
										<th>Participants</th>
										<th>Date Options</th>
										<th>Actions</th>
									</tr>
								</thead>
								<tbody>
									{polls?.map((poll) => (
										<tr key={poll.id}>
											<td>
												<a
													href={`/poll/${poll.id}`}
													className="link link-primary font-semibold"
													target="_blank"
													rel="noopener noreferrer"
												>
													{poll.title}
												</a>
											</td>
											<td className="max-w-xs truncate">
												{poll.description || (
													<span className="text-base-content/50 italic">
														No description
													</span>
												)}
											</td>
											<td className="whitespace-nowrap">
												{formatDate(poll.createdAt)}
											</td>
											<td className="text-center">
												<div className="badge badge-primary">
													{poll.participants?.length || 0}
												</div>
											</td>
											<td className="text-center">
												<div className="badge badge-secondary">
													{poll.dateOptions.length}
												</div>
											</td>
											<td>
												<div className="flex gap-2">
													<a
														href={`/poll/${poll.id}`}
														className="btn btn-info btn-sm"
														target="_blank"
														rel="noopener noreferrer"
													>
														View
													</a>
													<button
														type="button"
														onClick={() => handleDelete(poll.id)}
														className="btn btn-error btn-sm"
													>
														Delete
													</button>
												</div>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
