# Node on Debian (glibc) — reliable native deps (e.g. sharp)
FROM node:20-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
# Cloud Run sets PORT (often 8080); local default stays 3001 in server.js if unset
EXPOSE 8080

CMD ["node", "server.js"]
