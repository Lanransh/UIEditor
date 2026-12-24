import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

// npm ci clears node_modules, so only a successful install gets a marker.
const marker = 'node_modules/.ui-editor-install';
const installed = 'node_modules/.package-lock.json';
const record = process.argv[2] === '--record';
if (!record && (!existsSync(marker) || !existsSync(installed))) process.exit(1);

const tree = readFileSync(installed);
const fingerprint = createHash('sha256')
  .update([process.version, process.platform, process.arch].join('/'))
  .update(readFileSync('package.json'))
  .update(readFileSync('package-lock.json'))
  .update(tree)
  .digest('hex');

if (record) {
  writeFileSync(marker, fingerprint);
} else if (readFileSync(marker, 'utf8') !== fingerprint ||
  Object.keys(JSON.parse(tree).packages).some(path => !existsSync(`${path}/package.json`))) {
  process.exitCode = 1;
}
