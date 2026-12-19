// Every test keeps its logs and state in a temp folder, never in the real ~/.xe. @req FR:reactor/queue-feed/fresh.userdir.override
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.REACTOR_DIR = mkdtempSync(join(tmpdir(), 'reactor-test-home-'));
