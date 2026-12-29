import type { APIRoute } from 'astro';
import { unauthorized } from '../../../lib/auth';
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
import { canManage, toVisiblePoll } from '../../../lib/visitor';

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

    return json(await toVisiblePoll(cookies, poll));
  } catch (error) {
    return errorResponse(error, 'Failed to update poll');
  }
};

export const DELETE: APIRoute = async ({ params, cookies }) => {
  try {
    const redis = getRedisClient();
    const { id } = params;

    if (!id) {
      return new Response(
        JSON.stringify({ error: 'Poll ID is required' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Check if poll exists
    const pollData = await redis.get(`poll:${id}`);

    if (!pollData) {
      return new Response(
        JSON.stringify({ error: 'Poll not found' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!(await canManage(cookies, JSON.parse(pollData)))) return unauthorized();

    // Delete the poll and its activity tracking
    await redis.del(`poll:${id}`, `poll:${id}:activity`);

    return new Response(
      JSON.stringify({ message: 'Poll deleted successfully' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Error deleting poll:', error);
    return new Response(
      JSON.stringify({ error: 'Failed to delete poll' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
