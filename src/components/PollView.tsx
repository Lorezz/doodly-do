import React, { useState, useEffect, useRef } from 'react';
import { peopleAvailable } from '../lib/attendance';
import { isActive } from '../lib/subscribers';
import { usePollStore, type Participant, type Poll } from '../store/pollStore';
import PollForm from './PollForm';

interface PollViewProps {
  pollId: string;
}

export default function PollView({ pollId }: PollViewProps) {
  const getPoll = usePollStore((state) => state.getPoll);
  const addParticipant = usePollStore((state) => state.addParticipant);
  const deleteParticipant = usePollStore((state) => state.deleteParticipant);
  const updateParticipant = usePollStore((state) => state.updateParticipant);
  const updatePoll = usePollStore((state) => state.updatePoll);
  const deletePoll = usePollStore((state) => state.deletePoll);
  const loading = usePollStore((state) => state.loading);

  const [poll, setPoll] = useState<Poll | null>(null);
  const [participantName, setParticipantName] = useState('');
  const [availability, setAvailability] = useState<Record<string, boolean>>({});
  const [numPersons, setNumPersons] = useState(1);
  const [note, setNote] = useState('');
  const [email, setEmail] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isEditingPoll, setIsEditingPoll] = useState(false);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [updateNotification, setUpdateNotification] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 5000);
  };

  useEffect(() => {
    const fetchPoll = async () => {
      setIsLoading(true);
      try {
        const fetchedPoll = await getPoll(pollId);
        setPoll(fetchedPoll);
      } catch (error) {
        console.error('Error fetching poll:', error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchPoll();
  }, [pollId, getPoll]);

  // Set up SSE connection for real-time updates
  useEffect(() => {
    if (!pollId) return;

    let wasConnected = false;
    const eventSource = new EventSource(`/api/polls/${pollId}/events`);

    eventSource.onopen = () => {
      console.log('SSE connection established');
    };

    eventSource.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data);

        if (data.type === 'connected') {
          console.log('Connected to poll updates');
          // After a reconnection, catch up on what was missed meanwhile
          if (wasConnected) {
            const latestPoll = await getPoll(pollId, true);
            if (latestPoll) setPoll(latestPoll);
          }
          wasConnected = true;
          return;
        }

        const messages: Record<string, string> = {
          participant_added: `${data.participantName} just joined!`,
          participant_updated: `${data.participantName} changed their answer`,
          participant_deleted: `${data.participantName} left the poll`,
          poll_updated: 'The poll was updated',
        };

        if (messages[data.type]) {
          setUpdateNotification(messages[data.type]);

          // Auto-hide notification after 3 seconds
          setTimeout(() => setUpdateNotification(null), 3000);
        }

        if (messages[data.type] || data.type === 'email_confirmed') {
          // Refresh poll data with forceRefresh to bypass cache
          const updatedPoll = await getPoll(pollId, true);
          if (updatedPoll) {
            setPoll(updatedPoll);
          }
        }
      } catch (error) {
        console.error('Error parsing SSE message:', error);
      }
    };

    eventSource.onerror = (error) => {
      // Not closed here: the browser reconnects on its own
      console.error('SSE error:', error);
    };

    // Cleanup on unmount
    return () => {
      eventSource.close();
    };
  }, [pollId, getPoll]);

  const toggleAvailability = (dateOptionId: string) => {
    setAvailability((prev) => ({
      ...prev,
      [dateOptionId]: !prev[dateOptionId],
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!participantName.trim()) {
      showToast('Please enter your name', 'error');
      return;
    }

    setIsSubmitting(true);

    try {
      const entry = {
        name: participantName.trim(),
        // Every date on screen gets an answer, also the ones left unchecked
        availability: Object.fromEntries(
          (poll?.dateOptions ?? []).map(({ id }) => [id, availability[id] ?? false])
        ),
        numPersons: numPersons || 1,
        note: note.trim() || undefined,
        email: email.trim() || undefined,
      };

      const emails = editingId
        ? await updateParticipant(pollId, editingId, entry)
        : await addParticipant(pollId, entry);

      // Refresh poll data with forceRefresh
      setPoll(await getPoll(pollId, true));
      fillForm();

      if (emails.refused.length > 0) {
        showToast('Your answer is saved, but we cannot write to this email now. Try again later.', 'error');
      } else if (emails.sent.length > 0) {
        showToast('Your answer is saved! Open the link we sent you to add your email.', 'success');
      } else {
        showToast(editingId ? 'Your answer has been updated!' : 'Your availability has been recorded!', 'success');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to save your answer', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Loads an entry in the form to edit it, or empties the form for a new one
  const fillForm = (participant?: Participant) => {
    setEditingId(participant?.id ?? null);
    setParticipantName(participant?.name ?? '');
    setNumPersons(participant?.numPersons ?? 1);
    setNote(participant?.note ?? '');
    setEmail(participant?.email ?? '');
    setAvailability(participant?.availability ?? {});
  };

  const handleEdit = (participant: Participant) => {
    fillForm(participant);
    const nameField = document.getElementById('participantName');
    nameField?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    nameField?.focus({ preventScroll: true });
  };

  // Who would hear about a deletion: nobody once the last date has passed
  const subscriberCount = poll?.canManage && isActive(poll) ? (poll.subscriberCount ?? 0) : 0;

  const handleDeletePoll = async (notify: boolean) => {
    setIsDeleting(true);
    try {
      await deletePoll(pollId, notify);
      window.location.href = '/';
    } catch (error) {
      setIsDeleting(false);
      deleteDialog.current?.close();
      showToast(error instanceof Error ? error.message : 'Failed to delete poll', 'error');
    }
  };

  const handleDelete = async (participant: Participant) => {
    if (!participant.isMine && !confirm(`Delete the entry of ${participant.name}?`)) return;

    try {
      await deleteParticipant(pollId, participant.id);
      if (participant.id === editingId) fillForm();

      // Refresh poll data with forceRefresh
      const updatedPoll = await getPoll(pollId, true);
      setPoll(updatedPoll);

      showToast('Entry deleted', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to delete entry', 'error');
    }
  };

  const formatDate = (dateStr: string, time?: string) => {
    const date = new Date(dateStr);
    const formatted = date.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    return time ? `${formatted} at ${time}` : formatted;
  };

  const getAvailabilityCount = (dateOptionId: string) =>
    poll ? peopleAvailable(poll, dateOptionId) : 0;

  // Shared by the table and by the phone layout
  const renderWho = (participant: Participant) => (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="font-semibold">{participant.name}</span>
        {participant.numPersons && participant.numPersons > 1 && (
          <span className="badge badge-sm badge-primary">{participant.numPersons} people</span>
        )}
      </div>
      {participant.note && (
        <div className="text-xs text-base-content/70 italic">{participant.note}</div>
      )}
      {participant.email && (
        <div className="text-xs text-base-content/70">
          {participant.email}
        </div>
      )}
      {participant.emailPending && (
        <div className="text-xs text-base-content/70">
          Email added when you open the link we sent you
        </div>
      )}
    </div>
  );

  const renderActions = (participant: Participant) => (
    <>
      {participant.isMine && (
        <button
          type="button"
          onClick={() => handleEdit(participant)}
          className="btn btn-outline btn-sm mr-2"
          title="Edit your entry"
        >
          Edit
        </button>
      )}
      {(participant.isMine || poll?.canManage) && (
        <button
          type="button"
          onClick={() => handleDelete(participant)}
          className="btn btn-error btn-sm"
          title="Delete entry"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <title>Delete</title>
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
        </button>
      )}
    </>
  );

  if (isLoading) {
    return (
      <div className="card w-full max-w-2xl mx-auto bg-base-100 shadow-xl mt-8">
        <div className="card-body items-center text-center">
          <span className="loading loading-spinner loading-lg"></span>
          <p className="mt-4">Loading poll...</p>
        </div>
      </div>
    );
  }

  if (!poll) {
    return (
      <div className="card w-full max-w-2xl mx-auto bg-base-100 shadow-xl mt-8">
        <div className="card-body items-center text-center">
          <div className="alert alert-error">
            <svg xmlns="http://www.w3.org/2000/svg" className="stroke-current shrink-0 h-6 w-6" fill="none" viewBox="0 0 24 24">
              <title>Error</title>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>Poll Not Found</span>
          </div>
          <h2 className="card-title mt-4">Poll Not Found</h2>
          <p>The poll you're looking for doesn't exist.</p>
          <a href="/" className="btn btn-primary mt-4">
            Create a New Poll
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-6xl mx-auto space-y-6">
      {/* Real-time Update Toast Notification */}
      {updateNotification && (
        <div className="toast toast-top toast-center z-50">
          <div className="alert alert-info">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" className="stroke-current shrink-0 w-6 h-6">
              <title>Info</title>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{updateNotification}</span>
          </div>
        </div>
      )}

      {/* General Toast Notification */}
      {toast && (
        <div className="toast toast-top toast-center z-50">
          <div className={`alert ${toast.type === 'success' ? 'alert-success' : toast.type === 'error' ? 'alert-error' : 'alert-info'}`}>
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* Poll Header */}
      <div className="card bg-base-100 shadow-xl">
        <div className="card-body">
          {isEditingPoll ? (
            <>
              <h2 className="card-title text-2xl mb-4">Edit Poll</h2>
              <PollForm
                initial={poll}
                submitLabel="Save Changes"
                onSubmit={async (details) => {
                  const { poll, emails } = await updatePoll(pollId, details);
                  setPoll(poll);
                  setIsEditingPoll(false);
                  if (emails.refused.length > 0) {
                    showToast(`Poll updated, but we cannot write to ${emails.refused.join(', ')} now. Try again later.`, 'error');
                  } else {
                    showToast('Poll updated', 'success');
                  }
                }}
                onCancel={() => setIsEditingPoll(false)}
              />
            </>
          ) : (
            <>
              <h2 className="card-title text-3xl">{poll.title}</h2>
              {poll.description && (
                <p className="text-base-content/70">{poll.description}</p>
              )}
              {!!poll.pendingNotificationCount && (
                <p className="text-sm text-base-content/70">
                  Notification emails waiting to be confirmed: {poll.pendingNotificationCount}. Each one is
                  added when its link is opened, within 24 hours.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Availability Grid */}
      <div className="card bg-base-100 shadow-xl overflow-x-auto">
        <div className="card-body">
          <h3 className="card-title text-xl mb-4">Availability</h3>
          {/* Phones: one block per date, since a table would only show one at a time */}
          <div className="md:hidden">
            <ul className="space-y-3">
              {poll.dateOptions.map((option) => {
                const answers = [
                  { mark: '✓', label: 'Available', style: 'text-success', value: true },
                  { mark: '✗', label: 'Not available', style: 'text-error', value: false },
                  { mark: '?', label: 'Not answered yet', style: 'text-base-content/70', value: undefined },
                ].map((answer) => ({
                  ...answer,
                  people: poll.participants.filter((p) => p.availability[option.id] === answer.value),
                }));
                return (
                  <li key={option.id} className="rounded-lg border border-(--line) p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h4 className="font-semibold">{formatDate(option.date, option.time)}</h4>
                        {option.location && (
                          <p className="text-sm text-base-content/70">{option.location}</p>
                        )}
                      </div>
                      <span className="badge badge-neutral shrink-0">
                        {getAvailabilityCount(option.id)} available
                      </span>
                    </div>
                    {answers
                      .filter(({ people }) => people.length > 0)
                      .map(({ mark, label, style, people }) => (
                        <p key={label} className="mt-2 flex gap-2 wrap-anywhere">
                          <span className={`${style} font-bold w-4 shrink-0`} aria-hidden="true">{mark}</span>
                          <span className="sr-only">{label}:</span>
                          <span>{people
                            .map((p) => ((p.numPersons ?? 1) > 1 ? `${p.name} (${p.numPersons})` : p.name))
                            .join(', ')}</span>
                        </p>
                      ))}
                  </li>
                );
              })}
            </ul>

            <h4 className="font-display text-lg font-semibold mt-6">Who answered</h4>
            {poll.participants.length === 0 ? (
              <p className="mt-2 text-base-content/70">
                No participants yet. Be the first to add your availability!
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-(--line)">
                {poll.participants.map((participant) => (
                  <li key={participant.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0 wrap-anywhere">{renderWho(participant)}</div>
                    <div className="shrink-0">{renderActions(participant)}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="table table-zebra">
              <thead>
                <tr>
                  <th className="text-left">Participant</th>
                  {poll.dateOptions.map((option) => (
                    <th key={option.id} className="text-center">
                      <div className="flex flex-col gap-1">
                        <div className="font-semibold">{formatDate(option.date, option.time)}</div>
                        {option.location && (
                          <div className="text-xs font-normal text-base-content/70">{option.location}</div>
                        )}
                        <div className="badge badge-sm badge-neutral self-center">
                          {getAvailabilityCount(option.id)} available
                        </div>
                      </div>
                    </th>
                  ))}
                  <th className="text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                {poll.participants.length === 0 ? (
                  <tr>
                    <td colSpan={poll.dateOptions.length + 2} className="text-center text-base-content/50 italic">
                      No participants yet. Be the first to add your availability!
                    </td>
                  </tr>
                ) : (
                  poll.participants.map((participant) => (
                    <tr key={participant.id}>
                      <td>
                        {renderWho(participant)}
                      </td>
                      {poll.dateOptions.map((option) => (
                        <td key={option.id} className="text-center">
                          {participant.availability[option.id] === undefined ? (
                            <span className="text-base-content/50 text-2xl" title="Not answered yet">?</span>
                          ) : participant.availability[option.id] ? (
                            <span className="text-success text-2xl">✓</span>
                          ) : (
                            <span className="text-error text-2xl">✗</span>
                          )}
                        </td>
                      ))}
                      <td className="text-center">
                        {renderActions(participant)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Participation Form */}
      <div className="card bg-base-100 shadow-xl">
        <div className="card-body">
          <h3 className="card-title text-xl mb-4">
            {editingId ? 'Edit Your Availability' : 'Add Your Availability'}
          </h3>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="form-control">
              <label className="label" htmlFor="participantName">
                <span className="label-text font-semibold">Your Name *</span>
              </label>
              <input
                type="text"
                id="participantName"
                value={participantName}
                onChange={(e) => setParticipantName(e.target.value)}
                placeholder="Enter your name"
                className="input input-bordered w-full"
                required
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="form-control">
                <label className="label" htmlFor="numPersons">
                  <span className="label-text font-semibold">Number of People (optional)</span>
                </label>
                <input
                  type="number"
                  id="numPersons"
                  value={numPersons || ''}
                  onChange={(e) => setNumPersons(Number(e.target.value))}
                  min="1"
                  className="input input-bordered w-full"
                />
                <div className="label">
                  <span className="label-text-alt whitespace-normal">
                    You included. A rough idea is fine: it adds up to a headcount for each date
                  </span>
                </div>
              </div>

              <div className="form-control md:col-span-2">
                <label className="label" htmlFor="email">
                  <span className="label-text font-semibold">Email (optional)</span>
                </label>
                <input
                  type="email"
                  id="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="input input-bordered w-full"
                />
                <div className="label">
                  <span className="label-text-alt whitespace-normal">We send you a link to confirm it, then only write if the poll changes or is cancelled</span>
                </div>
              </div>
            </div>

            <div className="form-control">
              <label className="label" htmlFor="note">
                <span className="label-text font-semibold">Note (optional)</span>
              </label>
              <textarea
                id="note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add any additional notes..."
                rows={2}
                className="textarea textarea-bordered w-full"
              />
            </div>

            <div className="form-control">
              <div className="label">
                <span className="label-text font-semibold">Select dates you're available:</span>
              </div>
              <div className="space-y-3">
                {poll.dateOptions.map((option) => (
                  <div key={option.id} className="form-control">
                    <label className="label cursor-pointer justify-start gap-4 p-4 border border-base-300 rounded-lg hover:bg-base-200 transition-colors">
                      <input
                        type="checkbox"
                        checked={availability[option.id] || false}
                        onChange={() => toggleAvailability(option.id)}
                        className="checkbox checkbox-primary rounded-md"
                      />
                      <div className="flex flex-col">
                        <span className="label-text text-base">{formatDate(option.date, option.time)}</span>
                        {option.location && (
                          <span className="label-text-alt text-base-content/70">{option.location}</span>
                        )}
                      </div>
                    </label>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting || loading}
              className="btn btn-success w-full"
            >
              {isSubmitting ? 'Submitting...' : editingId ? 'Save Changes' : 'Submit Availability'}
            </button>
            {editingId && (
              <button type="button" onClick={() => fillForm()} className="btn btn-ghost w-full">
                Cancel
              </button>
            )}
          </form>
        </div>
      </div>

      {/* Share and delete buttons */}
      <div className="flex justify-center gap-4">
        <button
          type="button"
          onClick={() => {
            const url = window.location.href;
            navigator.clipboard.writeText(url);
            showToast('Poll URL copied to clipboard!', 'success');
          }}
          className="btn btn-outline"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <title>Share</title>
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
          </svg>
          Share Poll
        </button>
        {poll.canManage && (
          <>
            <button
              type="button"
              onClick={() => {
                setIsEditingPoll(true);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="btn btn-outline"
            >
              Edit Poll
            </button>
            <button
              type="button"
              onClick={() => {
                deleteDialog.current?.showModal();
                cancelDelete.current?.focus(); // So that Enter does not delete by accident
              }}
              className="btn btn-outline btn-error"
            >
              Delete Poll
            </button>
          </>
        )}
      </div>

      {/* Delete confirmation */}
      <dialog ref={deleteDialog} className="modal" aria-labelledby="delete-title">
        <div className="modal-box">
          <h3 id="delete-title" className="text-lg font-bold">Delete this poll?</h3>
          <p className="py-4">
            The poll and all its entries will be deleted. This cannot be undone.
            {subscriberCount > 0 &&
              ` ${subscriberCount === 1 ? '1 person' : `${subscriberCount} people`} asked for updates by email: do you want to tell them it was cancelled?`}
          </p>
          <div className="flex flex-col gap-2">
            {subscriberCount > 0 && (
              <button type="button" disabled={isDeleting} onClick={() => handleDeletePoll(true)} className="btn btn-error">
                Delete and Notify
              </button>
            )}
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => handleDeletePoll(false)}
              className={`btn btn-error ${subscriberCount > 0 ? 'btn-outline' : ''}`}
            >
              {subscriberCount > 0 ? 'Delete Without Notifying' : 'Delete'}
            </button>
            <button ref={cancelDelete} type="button" disabled={isDeleting} onClick={() => deleteDialog.current?.close()} className="btn btn-ghost">
              Cancel
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
