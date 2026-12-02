# lttdl container: bun, deno for YouTube JS challenges, ffmpeg and the python
# downloaders. downloader versions are pinned in docker/versions.env and bumped
# automatically by the bump-downloader workflow.

FROM oven/bun:1

COPY --from=denoland/deno:bin-2.9.8 /deno /usr/local/bin/deno

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        python3 \
        python3-venv \
        python3-pip \
        ffmpeg \
    && python3 -m venv /opt/dl-venv \
    && /opt/dl-venv/bin/pip install --no-cache-dir --upgrade pip \
    && rm -rf /var/lib/apt/lists/*

# pins live in a single file; sourcing it keeps this layer and the bump
# workflow in lockstep (no build args to keep in sync)
COPY docker/versions.env /tmp/versions.env
RUN . /tmp/versions.env \
    && /opt/dl-venv/bin/pip install --no-cache-dir \
        "yt-dlp[default]==${YT_DLP_VERSION}" \
        "instaloader==${INSTALOADER_VERSION}" \
        "pinterest-dl==${PINTEREST_DL_VERSION}" \
    && rm /tmp/versions.env

ENV PATH="/opt/dl-venv/bin:${PATH}"

WORKDIR /app
COPY package.json bun.lock tsconfig.json ./
RUN bun install --frozen-lockfile --production
COPY src ./src

# writable state dirs for a bare (volume-less) run
RUN mkdir -p /app/data /app/tmp /app/shared /app/logs \
    && chown -R bun:bun /app/data /app/tmp /app/shared /app/logs

USER bun
VOLUME /app/data /app/tmp /app/shared

CMD ["bun", "run", "start"]
