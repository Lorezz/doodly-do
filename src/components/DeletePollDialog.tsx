import { useEffect, useRef, useState } from 'react';
import { isActive } from '../lib/subscribers';
import type { Poll } from '../store/pollStore';

interface DeletePollDialogProps {
  poll: Poll;
  onDelete: (notify: boolean) => Promise<void>; // Expected to deal with its own errors
  onClose: () => void;
}

// Render it to ask for confirmation, remove it when it closes
export default function DeletePollDialog({ poll, onDelete, onClose }: DeletePollDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
    cancel.current?.focus(); // So that Enter does not delete by accident
  }, []);

  // Who would hear about a deletion: nobody once the last date has passed
  const subscriberCount = isActive(poll) ? (poll.subscriberCount ?? 0) : 0;

  // Closing the dialog gives the focus back to the button that opened it
  const handleDelete = async (notify: boolean) => {
    setIsDeleting(true);
    await onDelete(notify);
    dialog.current?.close();
  };

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby="delete-title"
      aria-describedby="delete-text"
      onClose={onClose}
    >
      <div className="modal-box">
        <h2 id="delete-title" className="text-lg font-bold wrap-anywhere">Delete "{poll.title}"?</h2>
        <p id="delete-text" className="py-4">
          The poll and all its entries will be deleted. This cannot be undone.
          {subscriberCount > 0 &&
            ` ${subscriberCount === 1 ? '1 person' : `${subscriberCount} people`} asked for updates by email: do you want to tell them it was cancelled?`}
        </p>
        <div className="flex flex-col gap-2">
          {subscriberCount > 0 && (
            <button type="button" disabled={isDeleting} onClick={() => handleDelete(true)} className="btn btn-error">
              Delete and Notify
            </button>
          )}
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => handleDelete(false)}
            className={`btn btn-error ${subscriberCount > 0 ? 'btn-outline' : ''}`}
          >
            {subscriberCount > 0 ? 'Delete Without Notifying' : 'Delete'}
          </button>
          <button ref={cancel} type="button" disabled={isDeleting} onClick={() => dialog.current?.close()} className="btn btn-ghost">
            Cancel
          </button>
        </div>
      </div>
    </dialog>
  );
}
