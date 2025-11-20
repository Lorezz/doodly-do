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
  guestId: string; // Cookie-based guest identifier
  numPersons?: number; // Number of people (defaults to 1)
  note?: string; // Small note from participant
  email?: string; // Email address (semicolon-separated)
}

export interface Poll {
  id: string;
  title: string;
  description?: string;
  dateOptions: DateOption[];
  participants: Participant[];
  createdAt: string;
  notificationEmails?: string; // Semicolon-separated email addresses
}

interface PollStore {
  polls: Record<string, Poll>;
  loading: boolean;
  error: string | null;
  createPoll: (poll: Omit<Poll, 'id' | 'participants' | 'createdAt'>) => Promise<string>;
  getPoll: (id: string, forceRefresh?: boolean) => Promise<Poll | null>;
  addParticipant: (pollId: string, participant: Omit<Participant, 'id'>) => Promise<void>;
  deleteParticipant: (pollId: string, participantId: string, guestId: string) => Promise<void>;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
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

      const { id, poll } = await response.json();

      set((state) => ({
        polls: {
          ...state.polls,
          [id]: poll,
        },
        loading: false,
      }));

      return id;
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

      const { poll } = await response.json();

      set((state) => ({
        polls: {
          ...state.polls,
          [pollId]: poll,
        },
        loading: false,
      }));
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to add participant';
      set({ error: errorMessage, loading: false });
      throw error;
    }
  },

  deleteParticipant: async (pollId, participantId, guestId) => {
    set({ loading: true, error: null });

    try {
      const response = await fetch(`/api/polls/${pollId}/participants/${participantId}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ guestId }),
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
}));
