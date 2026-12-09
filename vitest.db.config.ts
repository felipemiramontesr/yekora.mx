import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// FC 025: the Database (SQL) job runs only the real-SQL suites, against the MariaDB service that
// the job starts and migrates first. They share that database, so the files run one after the
// other (FC 084 T2.7: the p95 budget measures a quiet database, never a busy one).
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./', import.meta.url)) } },
  test: {
    environment: 'node',
    include: [
      'apps/api/src/db.integration.test.ts',
      'apps/api/src/perf.db.test.ts',
      'apps/api/src/sandboxPurge.db.test.ts',
    ],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    reporters: ['default', 'junit'],
    outputFile: { junit: 'test-results.xml' },
  },
});
