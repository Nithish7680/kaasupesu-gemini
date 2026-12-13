# KaasuPesu: Node plus the app's own files and its three packages: ws and the Gen AI SDK, which only live calls load, and
# redis, which loads only when REDIS_URL is set.
# The lockfile fixes their versions, and npm runs no install scripts.
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server.js ./
COPY public ./public
COPY src ./src
# Inside a container the server must listen on every address. docker-compose.yml passes no keys and no LIVE_CALLS, and
# .dockerignore keeps .env out, so `docker compose up` runs the keyless demo. Cloud Run turns live calls on with its own
# settings (scripts/deploy-cloud-run.sh) and signs in with its service account: still no key.
ENV HOST=0.0.0.0 PORT=8787
EXPOSE 8787
USER node
CMD ["node", "server.js"]
