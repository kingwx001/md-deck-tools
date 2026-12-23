# syntax=docker/dockerfile:1

# 基础镜像与 npm 源均可在构建时替换：
#   docker compose build --build-arg NODE_IMAGE=node:24-alpine --build-arg NPM_REGISTRY=https://registry.npmmirror.com app
# 默认用 Debian slim 而非 alpine：onnxruntime-node（YOLO 服务端推理）只发布 glibc 二进制，musl 加载不了。
ARG NODE_IMAGE=node:24-slim
ARG NPM_REGISTRY=https://registry.npmjs.org

FROM ${NODE_IMAGE} AS base
ARG NPM_REGISTRY
ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
RUN npm install --global pnpm@10.33.0 --registry="${NPM_REGISTRY}"

FROM base AS deps
ARG NPM_REGISTRY
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# .npmrc 使用 node-linker=hoisted，standalone 追踪依赖时不会把整份 .pnpm 存储带进产物
RUN pnpm install --frozen-lockfile --registry="${NPM_REGISTRY}"

FROM base AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nextjs

# 运行阶段只保留 standalone 产物、静态资源、public、模型与启动迁移 SQL
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs:nodejs /app/public ./public
COPY --from=build --chown=nextjs:nodejs /app/models ./models
COPY --from=build --chown=nextjs:nodejs /app/db/migrations ./db/migrations
# onnxruntime 的 linux 原生库在运行期 dlopen，standalone 追踪覆盖不到，单独补齐 linux/x64 一份
COPY --from=deps --chown=nextjs:nodejs /app/node_modules/onnxruntime-node/bin/napi-v6/linux/x64 ./node_modules/onnxruntime-node/bin/napi-v6/linux/x64

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=5 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
