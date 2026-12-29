import type { APIRoute } from 'astro';
import { isAdmin, unauthorized } from '../../../lib/auth';
import { getRedisClient } from '../../../lib/redis';

export const GET: APIRoute = async ({ params }) => {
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

    const poll = JSON.parse(pollData);

    return new Response(JSON.stringify(poll), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Error fetching poll:', error);
    return new Response(
      JSON.stringify({ error: 'Failed to fetch poll' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

export const DELETE: APIRoute = async ({ params, cookies }) => {
  try {
    if (!(await isAdmin(cookies))) return unauthorized();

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

    // Delete the poll
    await redis.del(`poll:${id}`);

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
