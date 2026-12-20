# Deploy

The reference deployment: one Cloud Run service running one container that serves the web app, the public packs and the metered assistant proxy. The commands use four values of your own, set once in the shell:

```
PROJECT=<your project id>
PROJECT_NUMBER=<its project number>
REGION=<a Cloud Run region>
DOMAIN=<an optional custom domain>
```

## 2. Changed paths → ship set

Merging to `main` deploys nothing. The service changes only when a tagged release is built and deployed (Build and release, below). This table says, for each changed path, whether a merge leaves a release owed. A ship tool may read it mechanically: the backticked paths in the first column, and the bold phrase that opens the second.

| Changed path | Ship action |
|---|---|
| `apps/**`, `packages/**`, `packs/**`, `Dockerfile`, `.dockerignore`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `tsconfig.json`, `.nvmrc` | **Nothing on merge** — these paths are what the image is built from, so the change is live only after the next tagged release. |
| `docs/**`, `scripts/**`, `test/**`, `.github/**`, `.githooks/**`, `vitest.config.ts`, `.editorconfig`, `.gitignore`, `.prettierrc`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `CONVENTIONS.md`, `LICENSE`, `NOTICE`, `README.md`, `SECURITY.md`, `TRADEMARKS.md` | **No deploy** — documentation, gates and repository tooling; nothing in the image changes. |

Three rules read the table. The most specific match wins: an exact file beats a directory. A path no row names is a stop, not a guess: add its row in the same change that adds the path. A new top-level file or directory therefore needs a row here.

## Owed after ship

- after **Nothing on merge**: the change is merged but not live. Cut a tagged release (Build and release) when it should reach the service; the advice and cards eval records for the merged tree are already on the branch, because the merge gate refuses a merge without them (Eval records at release; before merging, run the suites for the branch head as that section describes, either `pnpm eval:advice` and `pnpm eval:cards` with a provider key and a deployment, or the batch job, and commit `apps/web/evals/results` to the branch); the release also needs a statement record when the statement files changed.

## Target

- Platform: Google Cloud Run, one region.
- APIs enabled in the project: Cloud Run, Artifact Registry, Secret Manager, Cloud Build.
- Service name: `planner`.
- Instances: min 1, max 1. The usage meter is in memory; one instance keeps it correct and keeps the server free of any database (spec Decision 41). Do not raise max instances without moving the counter to a shared store.
- Concurrency: default. CPU always allocated: no.
- Request timeout: at least 240 seconds. `POST /api/statement` (a PDF statement read by the model, spec Decision 93) accepts a body of up to 16 MB and waits up to 240 seconds for the provider, where `POST /api/assistant` accepts 1 MB and waits 120; a service timeout shorter than that cuts a slow range off before the proxy can answer. This document does not record the deployed value: read it before a release with `gcloud run services describe planner --region $REGION --project $PROJECT --format='value(spec.template.spec.timeoutSeconds)'` and raise it with `--timeout` on the deploy if it is lower.

## What is injected at deploy, never in the image

- `MODEL_PROVIDER_KEY` from Secret Manager (`planner-provider-key`).
- `ALLOWANCE_DAILY`, `ALLOWANCE_MONTHLY`, `ALLOWANCE_DEPLOYMENT` as plain environment variables.
- `KEY_SOURCE`: optional, the path inside the image of a JavaScript module that decides which deployment key the proxy uses (spec Decision 95). Unset, the proxy uses `MODEL_PROVIDER_KEY` alone and answers as it always has. A deployment that wants its own way of choosing keys builds a private derived image that copies its module in and sets `KEY_SOURCE`, the way a theme can be baked in; whatever the module reads (its keys among them) is injected the same way as `MODEL_PROVIDER_KEY`, never put in the image. The module's default export takes the environment and returns a source (`hasKey`, `keyFor`, `failed`) or a promise of one; a module that is missing, throws while loading or returns anything else stops the proxy at start-up, so a bad module fails the deploy rather than serving without the assistant. The module is the deployer's code and lives with the deployer's files, not in this repository.
- `THEME_DIR`: a directory mounted from a private bucket (or baked into a private derived image) holding `theme.json` and the logo (and `logoDark`, an optional second logo for the dark variant). The public image ships the neutral placeholder and renders it when `THEME_DIR` is unset.
- `GUIDE_DIR`: optional, the same way, holding `overlay.json`, an adviser guide overlay (spec Decision 49) served at `/guide/*`. Unset, the app uses the shipped intake guide. An invalid overlay is reported in the app and the shipped guide is used.

## Build and release

Every release is built from a tagged commit by Cloud Build into Artifact Registry, then deployed to the `planner` service. Run from the repository root with `gcloud` authenticated against `$PROJECT`.

1. Tag the commit and push the tag:

   ```
   git tag vX.Y.Z && git push --tags
   ```

2. One-time: create the Artifact Registry repository and the provider-key secret (skip if they exist).

   ```
   gcloud artifacts repositories create planner --repository-format=docker --location=$REGION --project=$PROJECT
   printf '%s' "$PROVIDER_KEY" | gcloud secrets create planner-provider-key --data-file=- --project=$PROJECT
   gcloud secrets add-iam-policy-binding planner-provider-key --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" --role=roles/secretmanager.secretAccessor --project=$PROJECT
   ```

   To rotate the key: `printf '%s' "$PROVIDER_KEY" | gcloud secrets versions add planner-provider-key --data-file=-` and redeploy (the service reads `latest`).

3. Build the image with Cloud Build from the tagged checkout (the root `Dockerfile`). `APP_VERSION` is reported by `/api/health`, so the build goes through a small config rather than `--tag`:

   ```
   git checkout vX.Y.Z
   IMAGE=${REGION}-docker.pkg.dev/${PROJECT}/planner/planner:vX.Y.Z
   cat > /tmp/planner-cloudbuild.yaml <<EOF
   steps:
   - name: gcr.io/cloud-builders/docker
     args: ['build', '--build-arg', 'APP_VERSION=vX.Y.Z', '-t', '$IMAGE', '.']
   images: ['$IMAGE']
   EOF
   gcloud builds submit --config /tmp/planner-cloudbuild.yaml --project $PROJECT --region $REGION .
   ```

   (`gcloud builds submit --tag $IMAGE .` also works; the health route then reports `dev` as the version.)

4. Deploy:

   ```
   gcloud run deploy planner \
     --image ${REGION}-docker.pkg.dev/${PROJECT}/planner/planner:vX.Y.Z \
     --region $REGION --project $PROJECT \
     --platform managed --allow-unauthenticated \
     --port 8080 --min-instances 1 --max-instances 1 \
     --set-secrets MODEL_PROVIDER_KEY=planner-provider-key:latest \
     --set-env-vars PROVIDER=anthropic,ALLOWANCE_DAILY=40,ALLOWANCE_MONTHLY=400,ALLOWANCE_DEPLOYMENT=20000,LOG_LEVEL=info
   ```

   Theme: the public image has no `THEME_DIR`, so it renders the neutral placeholder. A branded deployment adds `--add-volume name=theme,type=cloud-storage,bucket=<private-theme-bucket>,readonly=true --add-volume-mount volume=theme,mount-path=/theme` and `THEME_DIR=/theme` in `--set-env-vars`, or builds a private derived image that copies the theme in and sets `THEME_DIR`. The bucket holds `theme.json` plus the logo and icon files and nothing else.

   Model ids default per provider (see `apps/proxy/README.md`); override with `MODEL_SMALL` and `MODEL_STRONG` in `--set-env-vars` when the provider retires one.

5. Smoke test (spec criterion 34), with `URL=$(gcloud run services describe planner --region $REGION --project $PROJECT --format='value(status.url)')`:

   ```
   curl -fsS "$URL/api/health"
   curl -fsS "$URL/api/config"                      # assistantAvailable true, providersPassing lists the configured provider
   curl -fsS "$URL/packs/us/pack.json" | head -c 200
   curl -fsS -X POST "$URL/api/assistant" -H 'content-type: application/json' -H 'x-install-id: smoke-0123456789abcdef' \
     -d '{"tier":"small","messages":[{"role":"user","content":[{"type":"text","text":"Reply with the single word ready."}]}]}'
   ```

   Then open `$URL` and confirm the three landing-page statements are visible, and read the request logs: `gcloud run services logs read planner --region $REGION --project $PROJECT --limit 50` must show the assistant line with route, status, tier, duration, install prefix and token counts, and no body text. A statement line carries route, status, duration, page count, range and token counts, and nothing of the file.

## Rollback

`gcloud run services update-traffic planner --to-revisions <previous>=100 --region $REGION --project $PROJECT`.

## Landing-page statements (spec D9)

Before anything else the demo says: the plan lives only in this browser; the assistant allowance is limited and resets daily; nothing shown is financial advice.

## Eval records at release

A release tag must carry a passing advice eval record (Decision 44) and a passing cards eval record (Decision 48). When the prompt, tools, loop, advice rules, example household or cases changed, run `PLANNER_EVAL_KEY=<your provider key> pnpm eval:advice` and `PLANNER_EVAL_KEY=<your provider key> pnpm eval:cards` against a deployment (`PLANNER_EVAL_URL`) before tagging, and commit `apps/web/evals/results/advice-<hash>.json` and `cards-<hash>.json`; `pnpm -F @planner/web eval:advice:check` and `eval:cards:check` say whether the current tree has them. The suites can also run as a batch job: `apps/web/evals/cloud/Dockerfile` builds an image that runs the suites (`job.sh`) and uploads the records, the logs and a `status.json` to `EVAL_BUCKET` under `EVAL_REF/` (`upload.mjs`, authenticated by the job's own service account), with the provider key reaching the job as `PLANNER_EVAL_KEY` from the platform's secret store.

A release tag must also carry a passing statement eval record for the reference provider (Decision 93). When the statement instruction, answer schema or route (`apps/proxy/src/statement-schema.ts`, `statement.ts`), the page's reader (`apps/web/src/assistant/statement-files.ts`) or the synthetic statements under `apps/web/evals/statements` changed, run `PLANNER_EVAL_KEY=<your provider key> pnpm -F @planner/web eval:statements` and commit `apps/web/evals/results/statements-<hash>.json`; `eval:statements:check` says whether the current tree has one. Unlike the other two suites, this one tests code that runs on the server: the deployment named by `PLANNER_EVAL_URL` must be serving the proxy of the tree being released, so deploy that tree as a revision that takes no traffic (`gcloud run deploy ... --no-traffic --tag eval`) and point the suite at the tagged revision's own address. The batch job runs this suite third and uploads its record and log with the others.

A deployment can also gate its releases on a replayed conversation (issue 207). The replay suite (`apps/web/evals/replay`) starts from an empty plan, replays a household's whole conversation against the real model, accepts every card and checks the plan it leaves, including what the plan panel's Income and Expenses rows show (a `figure` expectation). A real conversation is personal data, so the case file is kept outside this repository and never committed. Run it for the commit being released with `PLANNER_REPLAY_CASE=<case.json> PLANNER_EVAL_URL=<deployment> PLANNER_REPLAY_RECORDS=<folder outside the tree> pnpm -F @planner/web eval:replay`; besides its usual record it writes `<folder>/records/<commit>.json`, holding each run's pass and each expectation's id and result, never the household's values. A release script can then refuse a tag whose commit has no such record, or fewer passing runs than it requires.

## Publishing a release

Work stays in this repository. The public repository receives one commit per release, made by `scripts/export-public.sh` and published by hand. This repository never gets a public remote.

What it needs, none of which the steps above provide:

- This repository set up as for development (Node 22, `pnpm install`; see `README.md`, "Developing"), `gitleaks` installed, and the deny-list readable (`PLANNER_DENYLIST`, as for `pnpm hygiene`).
- A GitHub sign-in that may create a repository in the public organisation and push to it. Google Cloud credentials play no part.
- The licence fields and the product's public name settled in the tree, because the export publishes the tag's files as they are.
- A release tag cut after `scripts/ci-hygiene.sh` was added. An older tag carries a workflow that fails in a repository with no deny-list, and the export refuses it.

Once, before the first release is published:

1. Create the empty public repository and clone it somewhere outside this repository. A worktree of this repository will not do; the export refuses one.
2. In that clone, set the author to a GitHub no-reply address: `git config user.name "<name>"` and `git config user.email "<id>+<login>@users.noreply.github.com"`. The export refuses any other address, in `user.email` or in git's author and committer settings, so no personal address reaches the public history.

For each release, after the tag exists:

1. From this repository: `pnpm export:public vX.Y.Z /path/to/the/public/clone`.
2. The script refuses anything that is not a tag here, a tag already exported, and a public clone that is not exactly its last commit (any uncommitted, untracked, ignored or flagged file). It writes the tag's files, without `docs/briefs`, into a temporary folder and runs the hygiene gate and the secret scan there, over every file. Only when both pass does it make the commit "Release vX.Y.Z" in the public clone, built from that folder and compared with the tag entry by entry, and bring the clone's files up to date. Until then the clone is not touched, and none of the clone's own git hooks run.
3. Read the commit in the public clone (`git show --stat`).
4. Publish it from the public clone yourself. The script does not.

The public repository's CI runs the same workflow. It holds no deny-list, so its Hygiene step prints that it was skipped (`scripts/ci-hygiene.sh`); the files passed the gate in step 2.

## Custom domain

`gcloud beta run domain-mappings create --service planner --domain $DOMAIN --region $REGION --project $PROJECT`, then add the CNAME it prints (to ghs.googlehosted.com) once the domain is verified for the project.
