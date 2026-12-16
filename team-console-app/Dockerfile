# Hardened, zero-external-dependency Node.js 22 container
# Docker's official node:22-alpine, multi-arch index digest (pinned 2026-12-10; bump deliberately). From Amazon's public
# mirror of the official images, because Docker Hub often refuses CI (401, 429). The digest is the same on both.
FROM public.ecr.aws/docker/library/node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498 AS runtime

LABEL org.opencontainers.image.title="Workplane" \
      org.opencontainers.image.description="IBM Cloud Workplane launchpad, project outputs inspector, watsonx.ai assistant, and shared team MCP server" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="1.0.0"

ENV NODE_ENV=production \
    PORT=8080

WORKDIR /opt/team-console

COPY --chown=1000:1000 package.json ./
COPY --chown=1000:1000 config ./config
COPY --chown=1000:1000 src ./src
COPY --chown=1000:1000 public ./public
COPY --chown=1000:1000 default-skills ./default-skills

RUN mkdir -p /opt/team-console/data && chown -R 1000:1000 /opt/team-console

USER 1000

EXPOSE 8080

# Code Engine ignores HEALTHCHECK (it uses its own probes); kept for local docker runs.
# hadolint ignore=DL3025
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/index.js"]
