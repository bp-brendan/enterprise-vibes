# Hardened, zero-external-dependency Node.js 22 container
# Maximizes IBM Cloud Container Registry Vulnerability Advisor score
FROM node:22-alpine AS runtime

LABEL org.opencontainers.image.title="Enterprise Vibes" \
      org.opencontainers.image.description="Single-user IBM Cloud vibe coding studio and static web host with watsonx.ai Granite integration" \
      org.opencontainers.image.licenses="Apache-2.0"

ENV NODE_ENV=production \
    PORT=8080

WORKDIR /opt/enterprise-vibes

COPY --chown=1000:1000 package.json ./
COPY --chown=1000:1000 src ./src
COPY --chown=1000:1000 public ./public

RUN mkdir -p /opt/enterprise-vibes/data && chown -R 1000:1000 /opt/enterprise-vibes

USER 1000

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/index.js"]
