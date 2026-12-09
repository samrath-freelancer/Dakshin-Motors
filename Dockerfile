# ---------- Build stage ----------
FROM node:24-alpine AS base
RUN apk add --no-cache ffmpeg vips-dev python3 make g++
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --legacy-peer-deps; else npm install --legacy-peer-deps; fi
COPY . .
RUN npm run build

# ---------- Runtime stage ----------
FROM node:24-alpine AS runner
RUN apk add --no-cache ffmpeg vips
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=base /app/package*.json ./
COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/dist ./dist
COPY --from=base /app/server ./server
COPY --from=base /app/server.ts ./server.ts
COPY --from=base /app/public ./public
COPY --from=base /app/src/assets ./src/assets

# Ship the pre-generated demo media so a cold container does not have to spend
# minutes re-rendering 360° frames and image renditions before serving traffic.
# .dockerignore keeps the DB, secrets, originals/ and tmp/ out of this copy.
COPY --from=base /app/storage ./storage

RUN mkdir -p /app/storage/originals /app/storage/tmp

EXPOSE 3000
CMD ["npm", "run", "start"]
