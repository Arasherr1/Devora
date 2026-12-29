# The binary is cross-compiled by "make image" with CGO_ENABLED=0.
FROM node:24-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f
# BuildKit supplies only the allowlisted artifacts from .dockerignore.
RUN --mount=type=bind,target=/build \
    install -d -o 1000 -g 1000 -m 0755 /workspace && \
    install -m 0555 /build/.build/workspace /usr/local/bin/devora-workspace && \
    src=/build/.build/node_modules/typescript && \
    dest=/opt/devora/node_modules/typescript && \
    install -d -m 0755 "$dest/lib" && \
    install -m 0444 "$src/package.json" "$src/LICENSE.txt" "$src/ThirdPartyNoticeText.txt" "$dest/" && \
    install -m 0444 "$src"/lib/lib*.d.ts "$src/lib/typescript.js" "$dest/lib/" && \
    install -m 0444 /build/lsp/main.mts /build/lsp/service.mts /opt/devora/
USER 1000:1000
WORKDIR /workspace
ENV HOME=/tmp TERM=xterm-256color
ENTRYPOINT ["/bin/sleep","infinity"]
