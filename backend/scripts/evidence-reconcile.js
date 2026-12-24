// Evidence storage reconciliation CLI.
// Dry run by default; production requires --allow-production; --apply deletes.
// Usage: npm run evidence:reconcile [-- --apply] [-- --allow-production]

import { createEvidenceStorage } from '../src/private-storage.js';
import {
  reconcileEvidenceStorage,
  resolveEvidenceRetentionPolicy,
  resolveReconcileMode,
} from '../src/evidence-reconcile.js';
import { createWorkflowRepositoryFromEnv } from '../src/repository-factory.js';

const mode = resolveReconcileMode({ argv: process.argv.slice(2), env: process.env });
if (mode.refused) {
  console.error(`Evidence reconcile refused: ${mode.reason}`);
  process.exit(2);
}

const { repo, status } = createWorkflowRepositoryFromEnv(process.env);
if (!repo) {
  console.error(`Evidence reconcile blocked: ${status.reason}`);
  process.exit(1);
}

const storage = createEvidenceStorage({ env: process.env });
const policy = resolveEvidenceRetentionPolicy(process.env);

try {
  const summary = await reconcileEvidenceStorage({
    repository: repo,
    storage,
    now: () => Date.now(),
    retentionDays: policy.rejectedRetentionDays,
    stagingTtlHours: policy.stagingTtlHours,
    unreferencedGraceHours: policy.unreferencedGraceHours,
    dryRun: !mode.apply,
  });
  console.log(JSON.stringify(summary, null, 2));
  if (!mode.apply) {
    console.log('Dry run only. Re-run with --apply to delete the listed objects.');
  }
} catch (err) {
  console.error(`Evidence reconcile failed: ${err?.code ?? 'UNKNOWN'} - ${err?.message ?? err}`);
  process.exit(1);
}
