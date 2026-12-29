import type { APIRoute } from 'astro';
import { getRedisClient } from '../../../../../lib/redis';
import { trackPollActivity } from '../../../../../lib/scheduler';
import { canManage, isMine, toVisiblePoll, type StoredPoll } from '../../../../../lib/visitor';

export const DELETE: APIRoute = async ({ params, cookies }) => {
  try {
    const redis = getRedisClient();
    const { id, participantId } = params;

    if (!id || !participantId) {
      return new Response(
        JSON.stringify({ error: 'Poll ID and Participant ID are required' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Get existing poll
    const pollData = await redis.get(`poll:${id}`);

    if (!pollData) {
      return new Response(
        JSON.stringify({ error: 'Poll not found' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const poll: StoredPoll = JSON.parse(pollData);

    // Find the participant
    const participantIndex = poll.participants.findIndex(
      (p) => p.id === participantId
    );

    if (participantIndex === -1) {
      return new Response(
        JSON.stringify({ error: 'Participant not found' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const participant = poll.participants[participantIndex];

    // Only who added the entry, the poll owner or an administrator
    if (!isMine(cookies, participant) && !(await canManage(cookies, poll))) {
      return new Response(
        JSON.stringify({ error: 'You can only delete your own entries' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Remove the participant
    poll.participants.splice(participantIndex, 1);

    // Save updated poll back to Redis
    await redis.set(`poll:${id}`, JSON.stringify(poll));

    // Publish update event to Redis pub/sub channel
    await redis.publish(
      `poll:${id}:updates`,
      JSON.stringify({
        type: 'participant_deleted',
        participantName: participant.name,
        timestamp: new Date().toISOString(),
      })
    );

    // Track activity for notifications
    await trackPollActivity(id);

    return new Response(JSON.stringify({ poll: await toVisiblePoll(cookies, poll) }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Error deleting participant:', error);
    return new Response(
      JSON.stringify({ error: 'Failed to delete participant' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
