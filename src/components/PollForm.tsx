import React, { useState } from 'react';
import type { DateOption, Poll, PollDetails } from '../store/pollStore';

interface TempDateOption extends Omit<DateOption, 'id'> {
  id?: string; // Only options that are already saved have one
  tempId: string;
}

interface PollFormProps {
  initial?: Poll; // The poll to edit, or nothing for a new one
  submitLabel: string;
  onSubmit: (details: PollDetails) => Promise<void>;
  onCancel?: () => void;
}

const emptyOption = (): TempDateOption => ({
  date: '',
  time: '',
  location: '',
  tempId: crypto.randomUUID(),
});

export default function PollForm({ initial, submitLabel, onSubmit, onCancel }: PollFormProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [ownerEmail, setOwnerEmail] = useState(initial?.ownerEmail ?? '');
  const [notificationEmails, setNotificationEmails] = useState(initial?.notificationEmails ?? '');
  const [dateOptions, setDateOptions] = useState<TempDateOption[]>(
    initial?.dateOptions.map((option) => ({
      ...option,
      time: option.time ?? '',
      location: option.location ?? '',
      tempId: option.id,
    })) ?? [emptyOption()]
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addDateOption = () => {
    setDateOptions([...dateOptions, emptyOption()]);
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

    // The browser already requires a title and the dates, but accepts spaces
    if (!title.trim()) {
      setError('Please provide a title');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        title: title.trim(),
        description: description.trim(),
        ownerEmail: ownerEmail.trim() || undefined,
        notificationEmails: notificationEmails.trim() || undefined,
        dateOptions: dateOptions.map((option) => ({
          id: option.id ?? crypto.randomUUID(),
          date: option.date,
          time: option.time || undefined,
          location: option.location || undefined,
        })),
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Failed to save the poll');
      setSaving(false);
    }
  };

  return (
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
        <label className="label" htmlFor="ownerEmail">
          <span className="label-text font-semibold">Your Email (optional)</span>
        </label>
        <input
          type="email"
          id="ownerEmail"
          value={ownerEmail}
          onChange={(e) => setOwnerEmail(e.target.value)}
          placeholder="you@example.com"
          autoComplete="email"
          className="input input-bordered w-full"
        />
        <div className="label">
          <span className="label-text-alt whitespace-normal">
            To manage the poll from other devices too. Without it, only this browser can.
          </span>
        </div>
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
          <span className="label-text-alt whitespace-normal">Who hears about new answers. Separate multiple emails with semicolons (;). Each one gets a link to confirm it.</span>
        </div>
      </div>

      <div className="form-control">
        <label className="label" htmlFor="date-option-0">
          <span className="label-text font-semibold">Date Options *</span>
        </label>
        {initial && (
          <p className="text-sm text-base-content/80 mb-2">
            Changing the day or time of an option clears the answers it already has.
          </p>
        )}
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

      {error && <div role="alert" className="alert alert-error">{error}</div>}

      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="btn btn-primary flex-1">
          {saving ? 'Saving...' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="btn btn-ghost">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
