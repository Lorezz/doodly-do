import type { APIRoute } from 'astro';
import { reload, setEntryEmail } from '../../../../../lib/addresses';
import { skipNotice } from '../../../../../lib/notices';
import {
  answersFor,
  changePoll,
  errorResponse,
  json,
  publishUpdate,
  readEntry,
  Refused,
} from '../../../../../lib/polls';
import { trackPollActivity } from '../../../../../lib/scheduler';
import {
  canManage,
  identifyVisitor,
  isMine,
  toVisiblePoll,
  type StoredPoll,
} from '../../../../../lib/visitor';

function findEntry(poll: StoredPoll, participantId?: string) {
  const participant = poll.participants.find((p) => p.id === participantId);
  if (!participant) throw new Refused(404, 'Participant not found');
  return participant;
}

// Only for who added the entry: nobody else can answer in their place
export const PATCH: APIRoute = async ({ params, request, cookies }) => {
  try {
    const { email, ...entry } = readEntry(await request.json());

    const poll = await changePoll(params.id, (poll) => {
      const participant = findEntry(poll, params.participantId);
      if (!isMine(cookies, participant)) {
        throw new Refused(403, 'You can only edit your own entries');
      }
      Object.assign(participant, entry, {
        availability: answersFor(poll.dateOptions, entry.availability),
      });
      skipNotice(poll, participant.id);
    });

    await publishUpdate(poll.id, 'participant_updated', entry.name);
    await trackPollActivity(poll.id);

    const visitor = identifyVisitor(cookies);
    const emails = await setEntryEmail(poll, String(params.participantId), email, visitor);
    return json({ poll: await toVisiblePoll(cookies, await reload(poll.id)), emails });
  } catch (error) {
    return errorResponse(error, 'Failed to update participant');
  }
};

// For who added the entry, the poll owner and administrators
export const DELETE: APIRoute = async ({ params, cookies }) => {
  try {
    let name = '';

    const poll = await changePoll(params.id, async (poll) => {
      const participant = findEntry(poll, params.participantId);
      if (!isMine(cookies, participant) && !(await canManage(cookies, poll))) {
        throw new Refused(403, 'You can only delete your own entries');
      }
      name = participant.name;
      poll.participants = poll.participants.filter((p) => p !== participant);
    });

    await publishUpdate(poll.id, 'participant_deleted', name);
    await trackPollActivity(poll.id);

    return json({ poll: await toVisiblePoll(cookies, poll) });
  } catch (error) {
    return errorResponse(error, 'Failed to delete participant');
  }
};
