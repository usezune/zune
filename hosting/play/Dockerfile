# The play-money ZUNE. No real keys or money. Build from the zune folder.
FROM node:24-trixie-slim AS tools
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates
RUN curl -fsSLo /tmp/s.tgz https://github.com/solana-foundation/surfpool/releases/download/v1.11.0/surfpool-linux-x64.tar.gz && echo "6b680319a5567ca4df5cb0f8022e562fd9ea9a86b99d5012ba9b6b188bb07765  /tmp/s.tgz" | sha256sum -c && mkdir /tmp/s && tar -xzf /tmp/s.tgz -C /tmp/s && install -m 755 "$(find /tmp/s -type f -name surfpool | head -1)" /usr/local/bin/surfpool && surfpool --version

FROM node:24-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tini && rm -rf /var/lib/apt/lists/*
WORKDIR /zune
COPY package.json package-lock.json ./
COPY vendor vendor
RUN npm ci --ignore-scripts --omit=dev
COPY --from=tools /usr/local/bin/surfpool /usr/local/bin/surfpool
COPY server.mjs cosigner.mjs ./
COPY src src
COPY public public
COPY scripts scripts
COPY test/lib test/lib
COPY program/target/sbpf-solana-solana/release/*.so program/target/sbpf-solana-solana/release/
ENV SURFPOOL=/usr/local/bin/surfpool NODE_ENV=production NODE_OPTIONS="--max-old-space-size=160 --max-semi-space-size=1" ZUNE_ON_DISK=1 ZUNE_SLOT_MS=400 ZUNE_STATE=/tmp/zune-state MALLOC_ARENA_MAX=2 MALLOC_MMAP_THRESHOLD_=65536 MALLOC_TRIM_THRESHOLD_=131072
USER node
EXPOSE 4747
ENTRYPOINT ["tini", "--"]
CMD ["node", "--max-old-space-size=48", "scripts/front-door.mjs"]
