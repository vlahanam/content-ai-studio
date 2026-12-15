FROM node:22-alpine AS base

WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS test

RUN npm ci
COPY media.mjs server.mjs ./
COPY public/ ./public/
COPY test/ ./test/
USER node
CMD ["npm", "test"]

FROM base AS runtime

ENV NODE_ENV=production
RUN npm ci --omit=dev
COPY media.mjs server.mjs ./
COPY public/ ./public/
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
