import type { APIRoute } from 'astro';
import { getRedisClient } from '../../../../../lib/redis';
import { trackPollActivity } from '../../../../../lib/scheduler';
import type { Poll } from '../../../../../store/pollStore';

export const DELETE: APIRoute = async ({ params, request }) => {
  try {
    const redis = getRedisClient();
    const { id, participantId } = params;

    if (!id || !participantId) {
      return new Response(
        JSON.stringify({ error: 'Poll ID and Participant ID are required' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const body = await request.json();
    const { guestId } = body;

    if (!guestId) {
      return new Response(
        JSON.stringify({ error: 'Guest ID is required' }),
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

    const poll: Poll = JSON.parse(pollData);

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

    // Verify that the guestId matches
    if (participant.guestId !== guestId) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized: You can only delete your own entries' }),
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

    return new Response(JSON.stringify({ poll }), {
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
