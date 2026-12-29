import type { APIRoute } from 'astro';
import { reload, setEntryEmail } from '../../../../lib/addresses';
import { rememberPoll } from '../../../../lib/myPolls';
import {
  answersFor,
  changePoll,
  errorResponse,
  json,
  publishUpdate,
  readEntry,
} from '../../../../lib/polls';
import { trackPollActivity } from '../../../../lib/scheduler';
import { identifyVisitor, toVisiblePoll } from '../../../../lib/visitor';

export const POST: APIRoute = async ({ params, request, cookies }) => {
  try {
    const { email, ...entry } = readEntry(await request.json());
    const participantId = crypto.randomUUID();
    const guestHash = identifyVisitor(cookies);

    const poll = await changePoll(params.id, (poll) => {
      poll.participants.push({
        ...entry,
        id: participantId,
        availability: answersFor(poll.dateOptions, entry.availability),
        guestHash,
      });
    });

    await rememberPoll(guestHash, poll.id);
    await publishUpdate(poll.id, 'participant_added', entry.name);
    await trackPollActivity(poll.id);

    const emails = await setEntryEmail(poll, participantId, email, guestHash);
    const visiblePoll = await toVisiblePoll(cookies, await reload(poll.id));
    const participant = visiblePoll.participants.find((p) => p.id === participantId);
    return json({ participant, poll: visiblePoll, emails }, 201);
  } catch (error) {
    return errorResponse(error, 'Failed to add participant');
  }
};
