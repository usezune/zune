# The real ZUNE, for both Fly machines. Build from the zune folder, after npm run build:web. No keys or passwords go in here.
FROM node:24-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tini && rm -rf /var/lib/apt/lists/*
WORKDIR /zune
COPY package.json package-lock.json ./
COPY vendor vendor
RUN npm ci --ignore-scripts --omit=dev
COPY server.mjs cosigner.mjs ./
COPY src src
COPY public public
COPY scripts/front-door.mjs scripts/preflight.mjs scripts/
COPY hosting/fly/start.mjs hosting/fly/
COPY program/target/sbpf-solana-solana/release/*.so program/target/sbpf-solana-solana/release/
ENV NODE_ENV=production
EXPOSE 4747
ENTRYPOINT ["tini", "-s", "--"]
CMD ["node", "--disable-warning=ExperimentalWarning", "hosting/fly/start.mjs"]
