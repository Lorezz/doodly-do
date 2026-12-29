import type { APIRoute } from 'astro';
import { getSecret } from 'astro:env/server';
import Redis from 'ioredis';

export const GET: APIRoute = async ({ params }) => {
  const { id } = params;

  if (!id) {
    return new Response(JSON.stringify({ error: 'Poll ID is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Create a dedicated Redis subscriber client
  const subscriber = new Redis(getSecret('REDIS_URL') ?? '');

  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();

      // Send initial connection message
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ type: 'connected' })}\n\n`)
      );

      // Subscribe to poll updates channel
      subscriber.subscribe(`poll:${id}:updates`, (err) => {
        if (err) {
          console.error('Failed to subscribe to Redis channel:', err);
          controller.close();
          subscriber.quit();
        }
      });

      // Handle incoming messages
      subscriber.on('message', (channel, message) => {
        if (channel === `poll:${id}:updates`) {
          controller.enqueue(encoder.encode(`data: ${message}\n\n`));
        }
      });

      // Handle Redis errors
      subscriber.on('error', (err) => {
        console.error('Redis subscriber error:', err);
      });
    },
    cancel() {
      // Clean up when client disconnects
      subscriber.unsubscribe(`poll:${id}:updates`);
      subscriber.quit();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
};
