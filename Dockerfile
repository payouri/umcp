FROM oven/bun:1.5.0 AS build
WORKDIR /src
COPY . .
RUN bun install --frozen-lockfile && bun run build

FROM docker:29.10.1-cli AS docker-cli

FROM debian:bookworm-slim
# The node the Gateway downloads for npm entries links against libatomic.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libatomic1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/dist/umcp /usr/local/bin/umcp
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker

ENV XDG_CONFIG_HOME=/config \
    XDG_DATA_HOME=/data \
    XDG_STATE_HOME=/state \
    UMCP_MASTER_KEY_FILE=/run/secrets/master_key \
    UMCP_DOCKER_SOCKET=/var/run/docker.sock
RUN mkdir -p /config /data /state && chmod 1777 /config /data /state
VOLUME ["/config", "/data", "/state"]
ENTRYPOINT ["umcp"]
CMD ["serve", "--host", "0.0.0.0", "--port", "7337"]
