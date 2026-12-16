# Hardened, zero-external-dependency Node.js 22 container
# Maximizes IBM Cloud Container Registry Vulnerability Advisor score
# Docker's official node:22-alpine, multi-arch index digest (pinned 2026-12-10; bump deliberately). From Amazon's public
# mirror of the official images, because Docker Hub often refuses CI (401, 429). The digest is the same on both.
FROM public.ecr.aws/docker/library/node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498 AS runtime

LABEL org.opencontainers.image.title="Enterprise Vibes Clubhouse" \
      org.opencontainers.image.description="Single-user IBM Cloud vibe coding studio and static web host with watsonx.ai Granite integration" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="2.0.0"

ENV NODE_ENV=production \
    PORT=8080

WORKDIR /opt/enterprise-vibes

COPY --chown=1000:1000 package.json ./
COPY --chown=1000:1000 src ./src
COPY --chown=1000:1000 public ./public

RUN mkdir -p /opt/enterprise-vibes/data && chown -R 1000:1000 /opt/enterprise-vibes

USER 1000

EXPOSE 8080

# Code Engine ignores HEALTHCHECK (it uses its own probes); kept for local docker runs.
# The same image runs both roles: APP_ROLE=studio (default) and APP_ROLE=site.
# The health check uses shell form on purpose (a quoted node -e script); DL3025 targets the container CMD, which is JSON below.
# hadolint ignore=DL3025
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/index.js"]
