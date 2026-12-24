# Every base is pinned by digest, so the published image starts from the layers
# the e2e ran on. Bumping a tag means bumping its digest too. Dependabot does it
# for all but oven/bun, bumped by hand with packageManager:
#   docker buildx imagetools inspect <image:tag> --format '{{.Manifest.Digest}}'
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS build
WORKDIR /src
COPY . .
# X.Y.Z for a release. Without it, umcp says it is a development build.
ARG UMCP_BUILD_VERSION
RUN bun install --frozen-lockfile && bun run build
# Bun's license, for the runtime inside umcp, from the tag of the Bun that built it.
RUN bun -e 'const r = await fetch(`https://raw.githubusercontent.com/oven-sh/bun/bun-v${Bun.version}/LICENSE.md`); if (!r.ok) throw new Error(`Bun license: HTTP ${r.status}`); await Bun.write("dist/LICENSE-bun.md", r)'

FROM docker:29.10.1-cli@sha256:960ff7847fdf81be967b26b92fb38d89a2c887452d9c4e235e82b39737183967 AS docker-cli

FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c
# The node the Gateway downloads for npm entries links against libatomic.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libatomic1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/dist/umcp /usr/local/bin/umcp
COPY --from=build /src/dist/THIRD_PARTY_LICENSES.txt /src/dist/LICENSE-bun.md /usr/share/doc/umcp/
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
