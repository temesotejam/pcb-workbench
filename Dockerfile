# Candidate single-user hosted review service; no EasyEDA desktop or Bridge.
FROM node:22-bookworm-slim AS node
FROM oven/bun:1.3.0 AS bun
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
COPY scripts/install-kicad10.sh /tmp/install-kicad10.sh
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates software-properties-common python3 \
    && add-apt-repository --yes --no-update ppa:kicad/kicad-10.0-releases \
    && bash /tmp/install-kicad10.sh && rm -f /tmp/install-kicad10.sh && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin pcbwb
WORKDIR /app
RUN chown 10001:10001 /app
COPY --chown=10001:10001 . .
USER 10001:10001
RUN bun install && bun run build \
    && test -s dist/editor.html && test -s dist/catalog.json && test -s dist/footprint-preview.json
ENV HOME=/tmp QT_QPA_PLATFORM=offscreen PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
ENTRYPOINT ["python3", "scripts/manufacturing_server.py"]
