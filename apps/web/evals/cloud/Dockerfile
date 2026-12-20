# The eval suites as a batch container: the suites run once against the deployment named by PLANNER_EVAL_URL and
# the records are uploaded to a storage bucket. The provider key arrives as PLANNER_EVAL_KEY from the platform's
# secret store at run time; it is never baked into the image. Build context is the repository root.
#
#   docker build -f apps/web/evals/cloud/Dockerfile -t planner-evals .
#   environment: PLANNER_EVAL_KEY (secret), EVAL_BUCKET, EVAL_REF, optional PLANNER_EVAL_URL

FROM node:22-alpine
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/packs/package.json packages/packs/
COPY packages/tax/package.json packages/tax/
COPY packages/estimators/package.json packages/estimators/
COPY packages/storage/package.json packages/storage/
COPY packages/advice/package.json packages/advice/
COPY apps/web/package.json apps/web/
COPY apps/proxy/package.json apps/proxy/
RUN corepack enable && pnpm install --frozen-lockfile
COPY --chown=node:node . .
USER node
CMD ["sh", "apps/web/evals/cloud/job.sh"]
