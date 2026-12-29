import { create } from 'zustand';

export interface DateOption {
  id: string;
  date: string;
  time?: string;
  location?: string;
}

export interface Participant {
  id: string;
  name: string;
  availability: Record<string, boolean>; // dateOptionId -> isAvailable
  numPersons?: number; // Number of people (defaults to 1)
  note?: string; // Small note from participant
  email?: string; // Only visible to who entered it and to who manages the poll
  emailPending?: boolean; // Waiting for the link to be opened, only visible to the author
  isMine: boolean; // Added from this browser
}

export interface Poll {
  id: string;
  title: string;
  description?: string;
  dateOptions: DateOption[];
  participants: Participant[];
  createdAt: string;
  notificationEmails?: string; // Semicolon-separated, only visible to who manages the poll
  ownerEmail?: string; // Opens the poll to the owner on other browsers, same visibility
  ownerEmailPending?: boolean; // Its link is still to be opened, same visibility
  pendingNotificationCount?: number; // Links still to be opened, same visibility
  subscriberCount?: number; // Confirmed addresses on the poll, same visibility
  canManage: boolean; // This visitor is the owner or an administrator
}

export type PollDetails = Pick<Poll, 'title' | 'description' | 'ownerEmail' | 'notificationEmails' | 'dateOptions'>;
export type Entry = Omit<Participant, 'id' | 'isMine' | 'emailPending'>;

// What happened to the addresses entered: added, waiting for the link, or not usable now
export interface EmailResults {
  added: string[];
  sent: string[];
  refused: string[];
}

interface PollStore {
  polls: Record<string, Poll>;
  loading: boolean;
  error: string | null;
  createPoll: (poll: PollDetails) => Promise<{ poll: Poll; emails: EmailResults }>;
  getPoll: (id: string, forceRefresh?: boolean) => Promise<Poll | null>;
  addParticipant: (pollId: string, participant: Entry) => Promise<EmailResults>;
  deleteParticipant: (pollId: string, participantId: string) => Promise<void>;
  updateParticipant: (pollId: string, participantId: string, entry: Entry) => Promise<EmailResults>;
  updatePoll: (
    pollId: string,
    details: PollDetails
  ) => Promise<{ poll: Poll; emails: EmailResults }>;
  deletePoll: (pollId: string, notify?: boolean) => Promise<void>;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
}

async function patch(url: string, body: unknown) {
  const response = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to save');
  return data;
}

export const usePollStore = create<PollStore>((set, get) => ({
  polls: {},
  loading: false,
  error: null,

  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),

  createPoll: async (pollData) => {
    set({ loading: true, error: null });

    try {
      const response = await fetch('/api/polls', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(pollData),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to create poll');
      }

      const { id, poll, emails } = await response.json();

      set((state) => ({
        polls: {
          ...state.polls,
          [id]: poll,
        },
        loading: false,
      }));

      return { poll, emails };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to create poll';
      set({ error: errorMessage, loading: false });
      throw error;
    }
  },

  getPoll: async (id, forceRefresh = false) => {
    // Check if poll is already in local cache (skip if forceRefresh is true)
    if (!forceRefresh) {
      const cachedPoll = get().polls[id];
      if (cachedPoll) {
        return cachedPoll;
      }
    }

    set({ loading: true, error: null });

    try {
      const response = await fetch(`/api/polls/${id}`);

      if (!response.ok) {
        if (response.status === 404) {
          set({ loading: false });
          return null;
        }
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to fetch poll');
      }

      const poll = await response.json();

      set((state) => ({
        polls: {
          ...state.polls,
          [id]: poll,
        },
        loading: false,
      }));

      return poll;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to fetch poll';
      set({ error: errorMessage, loading: false });
      throw error;
    }
  },

  addParticipant: async (pollId, participantData) => {
    set({ loading: true, error: null });

    try {
      const response = await fetch(`/api/polls/${pollId}/participants`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(participantData),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to add participant');
      }

      const { emails, poll } = await response.json();

      set((state) => ({
        polls: {
          ...state.polls,
          [pollId]: poll,
        },
        loading: false,
      }));

      return emails;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to add participant';
      set({ error: errorMessage, loading: false });
      throw error;
    }
  },

  deleteParticipant: async (pollId, participantId) => {
    set({ loading: true, error: null });

    try {
      const response = await fetch(`/api/polls/${pollId}/participants/${participantId}`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to delete participant');
      }

      const { poll } = await response.json();

      set((state) => ({
        polls: {
          ...state.polls,
          [pollId]: poll,
        },
        loading: false,
      }));
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to delete participant';
      set({ error: errorMessage, loading: false });
      throw error;
    }
  },

  updateParticipant: async (pollId, participantId, entry) => {
    const { poll, emails } = await patch(`/api/polls/${pollId}/participants/${participantId}`, entry);
    set((state) => ({ polls: { ...state.polls, [pollId]: poll } }));
    return emails;
  },

  updatePoll: async (pollId, details) => {
    const { poll, emails } = await patch(`/api/polls/${pollId}`, details);
    set((state) => ({ polls: { ...state.polls, [pollId]: poll } }));
    return { poll, emails };
  },

  deletePoll: async (pollId, notify = false) => {
    const response = await fetch(`/api/polls/${pollId}${notify ? '?notify=true' : ''}`, {
      method: 'DELETE',
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'Failed to delete poll');
    }

    set((state) => {
      const { [pollId]: _deleted, ...polls } = state.polls;
      return { polls };
    });
  },
}));
