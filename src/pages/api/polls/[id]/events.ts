import type { APIRoute } from 'astro';
import { getSecret } from 'astro:env/server';
import Redis from 'ioredis';

const HEARTBEAT_MS = 25_000;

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

  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const cleanUp = () => {
    closed = true;
    clearInterval(heartbeat);
    subscriber.disconnect();
  };

  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      // An update can still arrive while the page is being closed
      const send = (text: string) => {
        if (!closed) controller.enqueue(encoder.encode(text));
      };

      // Handle incoming messages
      subscriber.on('message', (_channel, message) => {
        send(`data: ${message}\n\n`);
      });

      // Handle Redis errors
      subscriber.on('error', (err) => {
        console.error('Redis subscriber error:', err);
      });

      // Subscribe to poll updates channel
      subscriber.subscribe(`poll:${id}:updates`, (err) => {
        if (closed) return;
        if (err) {
          console.error('Failed to subscribe to Redis channel:', err);
          cleanUp();
          controller.close();
          return;
        }

        // Only now: updates published before the subscription would be lost
        send(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

        // Proxies cut connections that stay silent for too long
        heartbeat = setInterval(() => send(': keep-alive\n\n'), HEARTBEAT_MS);
      });
    },
    cancel() {
      // Clean up when client disconnects
      cleanUp();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // nginx would hold events back otherwise
    },
  });
};
