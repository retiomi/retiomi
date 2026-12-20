// Uploads one eval job's outcome to the bucket: status.json (each suite's exit code, hash and whether its record
// exists), the record files for the current hashes, and the logs, under EVAL_REF/EVAL_RUN/ (EVAL_REF/ when no run id
// is given). A run id per execution means a re-run for the same commit writes new objects: the job's account may
// create objects but not overwrite them, and an old run's files are never read as a new one's. Authenticates with the job's own
// service account through the metadata server; no key file, no SDK.
// Usage (from apps/web): node evals/cloud/upload.mjs <log dir> <advice exit> <cards exit> <statements exit>
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { adviceEvalHash, resultPath as advicePath } from '../advice/hash.mjs';
import { cardsEvalHash, resultPath as cardsPath } from '../cards/hash.mjs';
import { statementsEvalHash, resultPath as statementsPath } from '../statements/hash.mjs';

const [dir, adviceExit, cardsExit, statementsExit] = process.argv.slice(2);
const bucket = process.env.EVAL_BUCKET;
const ref = process.env.EVAL_REF;
const run = process.env.EVAL_RUN;
if (!dir || !bucket || !ref || statementsExit === undefined) throw new Error('usage: upload.mjs <log dir> <advice exit> <cards exit> <statements exit>, with EVAL_BUCKET and EVAL_REF set');
if (run !== undefined && !/^[A-Za-z0-9_-]{1,64}$/.test(run)) throw new Error(`EVAL_RUN must be letters, digits, - or _: ${run}`);
const prefix = run ? `${ref}/${run}` : ref;

const tokenRes = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' } });
if (!tokenRes.ok) throw new Error(`metadata token: HTTP ${tokenRes.status}`);
const { access_token: token } = await tokenRes.json();

async function put(name, body, type) {
  const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?uploadType=media&name=${encodeURIComponent(`${prefix}/${name}`)}`;
  const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': type }, body });
  if (!res.ok) throw new Error(`upload ${name}: HTTP ${res.status} ${await res.text()}`);
  console.log(`uploaded gs://${bucket}/${prefix}/${name}`);
}

const suites = [
  { name: 'advice', hash: adviceEvalHash(), path: advicePath(), exit: Number(adviceExit) },
  { name: 'cards', hash: cardsEvalHash(), path: cardsPath(), exit: Number(cardsExit) },
  { name: 'statements', hash: statementsEvalHash(), path: statementsPath(), exit: Number(statementsExit) },
];
for (const s of suites) {
  if (existsSync(s.path)) await put(basename(s.path), readFileSync(s.path), 'application/json');
  await put(`${s.name}.log`, readFileSync(`${dir}/${s.name}.log`), 'text/plain');
}
const status = { ref, run: run ?? null, at: new Date().toISOString(), suites: suites.map((s) => ({ name: s.name, hash: s.hash, exit: s.exit, record: existsSync(s.path) ? basename(s.path) : null })) };
await put('status.json', JSON.stringify(status, null, 2) + '\n', 'application/json');
