FROM node:20-alpine

WORKDIR /app

# Runtime and temporary build dependencies for native modules (bcrypt, sentry profiler) on arm64/amd64 Alpine
RUN apk add --no-cache openssl libc6-compat

COPY package*.json ./
RUN apk add --no-cache --virtual .build-deps python3 make g++ \
  && npm ci --omit=dev \
  && npm cache clean --force \
  && apk del .build-deps

COPY prisma ./prisma/
RUN npx prisma generate

COPY . .

RUN mkdir -p /app/uploads /app/logs && chown -R node:node /app
USER node

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["sh", "-c", "npx prisma db push && npm start"]
