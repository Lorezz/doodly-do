import type { APIRoute } from 'astro';
import { getRedisClient } from '../../../../lib/redis';
import { trackPollActivity } from '../../../../lib/scheduler';
import {
  identifyVisitor,
  toVisiblePoll,
  type StoredParticipant,
  type StoredPoll,
} from '../../../../lib/visitor';

export const POST: APIRoute = async ({ params, request, cookies }) => {
  try {
    const redis = getRedisClient();
    const { id } = params;

    if (!id) {
      return new Response(
        JSON.stringify({ error: 'Poll ID is required' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const body = await request.json();
    const { name, availability, numPersons, note, email } = body;

    if (!name || !availability) {
      return new Response(
        JSON.stringify({ error: 'Name and availability are required' }),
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

    // Create new participant
    const participantId = crypto.randomUUID();
    const newParticipant: StoredParticipant = {
      id: participantId,
      name,
      availability,
      guestHash: identifyVisitor(cookies),
      numPersons: numPersons || 1,
      note: note || undefined,
      email: email || undefined,
    };

    // Add participant to poll
    poll.participants.push(newParticipant);

    // Save updated poll back to Redis
    await redis.set(`poll:${id}`, JSON.stringify(poll));

    // Publish update event to Redis pub/sub channel
    await redis.publish(
      `poll:${id}:updates`,
      JSON.stringify({
        type: 'participant_added',
        participantName: name,
        timestamp: new Date().toISOString(),
      })
    );

    // Track activity for notifications
    await trackPollActivity(id);

    const visiblePoll = await toVisiblePoll(cookies, poll);
    const participant = visiblePoll.participants.find((p) => p.id === participantId);
    return new Response(JSON.stringify({ participant, poll: visiblePoll }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Error adding participant:', error);
    return new Response(
      JSON.stringify({ error: 'Failed to add participant' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
