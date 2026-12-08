FROM node:22-alpine AS base
RUN apk add --no-cache ffmpeg vips-dev python3 make g++
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --legacy-peer-deps; else npm install --legacy-peer-deps; fi
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
RUN apk add --no-cache ffmpeg vips
WORKDIR /app
ENV NODE_ENV=production
COPY --from=base /app/package*.json ./
COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/dist ./dist
COPY --from=base /app/server ./server
COPY --from=base /app/server.ts ./server.ts
COPY --from=base /app/public ./public
COPY --from=base /app/src/assets ./src/assets
EXPOSE 3000
CMD ["npm", "run", "start"]
