FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY scripts ./scripts
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY public ./public
# All mutable state lives here. Mount a host dir (e.g. /srv/apps/product-data).
ENV DB_PATH=/data/board.db
RUN mkdir -p /data && chown -R node:node /data /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
