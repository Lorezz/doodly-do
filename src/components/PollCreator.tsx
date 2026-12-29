import { useState } from 'react';
import { usePollStore } from '../store/pollStore';
import PollForm from './PollForm';

export default function PollCreator() {
  const [createdPollId, setCreatedPollId] = useState<string | null>(null);
  const [emailNote, setEmailNote] = useState('');
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  const createPoll = usePollStore((state) => state.createPoll);

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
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

          {emailNote && <div role="status" className="alert alert-info mt-2">{emailNote}</div>}

          <h2 className="card-title text-2xl mt-4">Share this URL with participants:</h2>

          <div className="join w-full mt-4">
            <input
              type="text"
              aria-label="Poll URL"
              value={getPollUrl()}
              readOnly
              className="input input-bordered join-item flex-1"
            />
            <button type="button" onClick={copyToClipboard} className="btn btn-accent join-item">
              Copy URL
            </button>
          </div>

          <div className="card-actions justify-center mt-6 gap-4">
            <a href={`/poll/${createdPollId}`} className="btn btn-primary">
              View Poll
            </a>
            <button
              type="button"
              onClick={() => setCreatedPollId(null)}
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

        <PollForm
          submitLabel="Create Poll"
          onSubmit={async (details) => {
            const { poll, emails } = await createPoll(details);
            setEmailNote(
              [
                emails.sent.length > 0 &&
                  `Open the link we sent to ${emails.sent.join(', ')} to get activity emails.`,
                emails.refused.length > 0 &&
                  `We cannot write to ${emails.refused.join(', ')} now: edit the poll later to try again.`,
              ]
                .filter(Boolean)
                .join(' ')
            );
            setCreatedPollId(poll.id);
          }}
        />
      </div>
    </div>
    </>
  );
}
