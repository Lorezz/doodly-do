import type { APIRoute } from 'astro';
import { reload, setNotificationEmails } from '../../../lib/addresses';
import { unauthorized } from '../../../lib/auth';
import { deletePoll, sendCancellation } from '../../../lib/cancellations';
import { editWithNotice } from '../../../lib/notices';
import {
  applyPollDetails,
  changePoll,
  errorResponse,
  json,
  publishUpdate,
  readPollDetails,
  Refused,
} from '../../../lib/polls';
import { getRedisClient } from '../../../lib/redis';
import { canManage, identifyVisitor, toVisiblePoll, type StoredPoll } from '../../../lib/visitor';

export const GET: APIRoute = async ({ params, cookies }) => {
  try {
    const redis = getRedisClient();
    const { id } = params;

    if (!id) {
      return new Response(
        JSON.stringify({ error: 'Poll ID is required' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const pollData = await redis.get(`poll:${id}`);

    if (!pollData) {
      return new Response(
        JSON.stringify({ error: 'Poll not found' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const poll = await toVisiblePoll(cookies, JSON.parse(pollData));

    return new Response(JSON.stringify(poll), {
      status: 200,
      // The content depends on who asks
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    console.error('Error fetching poll:', error);
    return new Response(
      JSON.stringify({ error: 'Failed to fetch poll' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

// For the poll owner and administrators
export const PATCH: APIRoute = async ({ params, request, cookies }) => {
  try {
    const details = readPollDetails(await request.json());

    const poll = await changePoll(params.id, async (poll) => {
      if (!(await canManage(cookies, poll))) {
        throw new Refused(403, 'Only the owner can edit this poll');
      }
      editWithNotice(poll, () => applyPollDetails(poll, details));
    });

    await publishUpdate(poll.id, 'poll_updated');

    const emails = await setNotificationEmails(
      poll,
      details.notificationEmails,
      identifyVisitor(cookies)
    );
    return json({ poll: await toVisiblePoll(cookies, await reload(poll.id)), emails });
  } catch (error) {
    return errorResponse(error, 'Failed to update poll');
  }
};

// For the poll owner and administrators. With ?notify=true, whoever left an
// address on a poll that is still active is told by email.
export const DELETE: APIRoute = async ({ params, request, cookies }) => {
  try {
    const pollData = await getRedisClient().get(`poll:${params.id}`);
    if (!pollData) throw new Refused(404, 'Poll not found');

    const poll: StoredPoll = JSON.parse(pollData);
    if (!(await canManage(cookies, poll))) return unauthorized();

    const notify = new URL(request.url).searchParams.get('notify') === 'true';
    const notified = await deletePoll(poll, notify);
    if (notified > 0) {
      // Not awaited: with many addresses it can take a while
      sendCancellation(poll.id).catch((error) =>
        console.error('Error sending cancellation:', error)
      );
    }

    return json({ message: 'Poll deleted successfully', notified });
  } catch (error) {
    return errorResponse(error, 'Failed to delete poll');
  }
};
