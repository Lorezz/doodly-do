# Build stage
FROM oven/bun:1 AS builder

WORKDIR /app

# Copy package files
COPY package.json bun.lock* ./

# Install dependencies
RUN bun install --frozen-lockfile

# Copy source code
COPY . .

# Build the application
RUN bun run build

# Production stage
FROM node:20-alpine AS runtime

WORKDIR /app

# Install dumb-init for proper signal handling
RUN apk add --no-cache dumb-init

# Copy built application from builder
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package.json ./

# Install only production dependencies using npm
# (Astro's node adapter requires node_modules for SSR)
COPY --from=builder /app/node_modules ./node_modules

# Expose the port the app runs on
EXPOSE 4321

# Set environment to production
ENV HOST=0.0.0.0
ENV PORT=4321
ENV NODE_ENV=production

# Use dumb-init to handle signals properly
ENTRYPOINT ["dumb-init", "--"]

# Start the Node.js server
CMD ["node", "./dist/server/entry.mjs"]
