# The binary is cross-compiled by "make image" with CGO_ENABLED=0.
FROM node:24-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f
RUN install -d -o 1000 -g 1000 -m 0755 /workspace
COPY --chmod=0555 .build/workspace /usr/local/bin/devora-workspace
USER 1000:1000
WORKDIR /workspace
ENV HOME=/tmp TERM=xterm-256color
ENTRYPOINT ["/bin/sleep","infinity"]
