import React, { useState } from 'react';
import { usePollStore, type DateOption } from '../store/pollStore';

interface TempDateOption extends Omit<DateOption, 'id'> {
  tempId: string;
}

export default function PollCreator() {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [notificationEmails, setNotificationEmails] = useState('');
  const [dateOptions, setDateOptions] = useState<TempDateOption[]>([
    { date: '', time: '', location: '', tempId: crypto.randomUUID() },
  ]);
  const [createdPollId, setCreatedPollId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  const createPoll = usePollStore((state) => state.createPoll);
  const loading = usePollStore((state) => state.loading);

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const addDateOption = () => {
    setDateOptions([...dateOptions, { date: '', time: '', location: '', tempId: crypto.randomUUID() }]);
  };

  const removeDateOption = (index: number) => {
    setDateOptions(dateOptions.filter((_, i) => i !== index));
  };

  const updateDateOption = (
    index: number,
    field: 'date' | 'time' | 'location',
    value: string
  ) => {
    const updated = [...dateOptions];
    updated[index] = { ...updated[index], [field]: value };
    setDateOptions(updated);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!title.trim() || dateOptions.length === 0) {
      showToast('Please provide a title and at least one date option', 'error');
      return;
    }

    const validDateOptions = dateOptions.filter((opt) => opt.date.trim() !== '');
    if (validDateOptions.length === 0) {
      showToast('Please provide at least one valid date', 'error');
      return;
    }

    try {
      const pollId = await createPoll({
        title: title.trim(),
        description: description.trim(),
        notificationEmails: notificationEmails.trim() || undefined,
        dateOptions: validDateOptions.map((opt) => ({
          id: crypto.randomUUID(),
          date: opt.date,
          time: opt.time || undefined,
          location: opt.location || undefined,
        })),
      });

      setCreatedPollId(pollId);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to create poll', 'error');
    }
  };

  const getPollUrl = () => {
    if (!createdPollId) return '';
    return `${window.location.origin}/poll/${createdPollId}`;
  };

  const copyToClipboard = () => {
    navigator.clipboard.writeText(getPollUrl());
    showToast('Poll URL copied to clipboard!', 'success');
  };

  if (createdPollId) {
    return (
      <>
        {/* Toast Notification */}
        {toast && (
          <div className="toast toast-top toast-center z-50">
            <div className={`alert ${toast.type === 'success' ? 'alert-success' : toast.type === 'error' ? 'alert-error' : 'alert-info'}`}>
              <span>{toast.message}</span>
            </div>
          </div>
        )}

        <div className="card w-full max-w-2xl mx-auto bg-base-100 shadow-xl">
        <div className="card-body">
          <div className="alert alert-success">
            <svg xmlns="http://www.w3.org/2000/svg" className="stroke-current shrink-0 h-6 w-6" fill="none" viewBox="0 0 24 24">
              <title>Success</title>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>Poll Created Successfully!</span>
          </div>

          <h2 className="card-title text-2xl mt-4">Share this URL with participants:</h2>

          <div className="join w-full mt-4">
            <input
              type="text"
              value={getPollUrl()}
              readOnly
              className="input input-bordered join-item flex-1"
            />
            <button type="button" onClick={copyToClipboard} className="btn btn-success join-item">
              Copy URL
            </button>
          </div>

          <div className="card-actions justify-center mt-6 gap-4">
            <a href={`/poll/${createdPollId}`} className="btn btn-primary">
              View Poll
            </a>
            <button
              type="button"
              onClick={() => {
                setCreatedPollId(null);
                setTitle('');
                setDescription('');
                setNotificationEmails('');
                setDateOptions([{ date: '', time: '', location: '', tempId: crypto.randomUUID() }]);
              }}
              className="btn btn-ghost"
            >
              Create Another Poll
            </button>
          </div>
        </div>
      </div>
      </>
    );
  }

  return (
    <>
      {/* Toast Notification */}
      {toast && (
        <div className="toast toast-top toast-center z-50">
          <div className={`alert ${toast.type === 'success' ? 'alert-success' : toast.type === 'error' ? 'alert-error' : 'alert-info'}`}>
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      <div className="card w-full max-w-2xl mx-auto bg-base-100 shadow-xl">
      <div className="card-body">
        <h2 className="card-title text-2xl mb-4">Create a New Poll</h2>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="form-control">
            <label className="label" htmlFor="title">
              <span className="label-text font-semibold">Poll Title *</span>
            </label>
            <input
              type="text"
              id="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Team Meeting"
              className="input input-bordered w-full"
              required
            />
          </div>

          <div className="form-control">
            <label className="label" htmlFor="description">
              <span className="label-text font-semibold">Description (optional)</span>
            </label>
            <textarea
              id="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Add any additional details..."
              rows={3}
              className="textarea textarea-bordered w-full"
            />
          </div>

          <div className="form-control">
            <label className="label" htmlFor="notificationEmails">
              <span className="label-text font-semibold">Notification Emails (optional)</span>
            </label>
            <input
              type="text"
              id="notificationEmails"
              value={notificationEmails}
              onChange={(e) => setNotificationEmails(e.target.value)}
              placeholder="email1@example.com;email2@example.com"
              className="input input-bordered w-full"
            />
            <div className="label">
              <span className="label-text-alt">Separate multiple emails with semicolons (;)</span>
            </div>
          </div>

          <div className="form-control">
            <label className="label" htmlFor="date-option-0">
              <span className="label-text font-semibold">Date Options *</span>
            </label>
            <div className="space-y-3">
              {dateOptions.map((option, index) => (
                <div key={option.tempId} className="space-y-2 p-3 border border-base-300 rounded-lg">
                  <div className="flex gap-2 items-center">
                    <input
                      type="date"
                      id={index === 0 ? 'date-option-0' : undefined}
                      value={option.date}
                      onChange={(e) => updateDateOption(index, 'date', e.target.value)}
                      className="input input-bordered flex-1"
                      required
                    />
                    <input
                      type="time"
                      value={option.time}
                      onChange={(e) => updateDateOption(index, 'time', e.target.value)}
                      placeholder="Time (optional)"
                      className="input input-bordered flex-1"
                    />
                    {dateOptions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeDateOption(index)}
                        className="btn btn-error btn-sm"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={option.location}
                    onChange={(e) => updateDateOption(index, 'location', e.target.value)}
                    placeholder="Location (optional)"
                    className="input input-bordered w-full"
                  />
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={addDateOption}
              className="btn btn-outline btn-sm mt-3"
            >
              + Add Date Option
            </button>
          </div>

          <button type="submit" disabled={loading} className="btn btn-primary w-full">
            {loading ? 'Creating...' : 'Create Poll'}
          </button>
        </form>
      </div>
    </div>
    </>
  );
}
