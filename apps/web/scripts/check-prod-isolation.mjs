import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const srcDir = path.join(webRoot, 'src');
const distDir = path.join(webRoot, 'dist');

const ALLOWED_SOURCE_FILES = new Set([
  path.join(srcDir, 'routes', 'demo.tsx'),
  path.join(srcDir, 'transports', 'local-demo-transport.ts'),
]);

const FORBIDDEN_SOURCE_PATTERNS = [
  /local-demo-transport/,
  /@qflow\/contracts\/demo/,
  /DemoTransportControls/,
];

function listFilesRecursive(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursive(full));
    } else if (entry.isFile() && /\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

const sourceViolations = [];
for (const file of listFilesRecursive(srcDir)) {
  if (ALLOWED_SOURCE_FILES.has(file)) {
    continue;
  }
  const content = fs.readFileSync(file, 'utf8');
  for (const pattern of FORBIDDEN_SOURCE_PATTERNS) {
    if (pattern.test(content)) {
      sourceViolations.push({
        file: path.relative(webRoot, file),
        pattern: pattern.source,
      });
    }
  }
}

if (sourceViolations.length > 0) {
  console.error('Production source isolation check FAILED:');
  for (const v of sourceViolations) {
    console.error(`  - ${v.file} matched /${v.pattern}/`);
  }
  process.exit(1);
}

const FORBIDDEN_BUNDLE_STRINGS = [
  'DemoTransportControls',
  'LocalDemoTransport',
  'emitirSenhaTeste',
  'resetarCenario',
  'trocarTemplateDemo',
  'qflow-demo-v1',
];

const indexHtmlPath = path.join(distDir, 'index.html');
if (fs.existsSync(indexHtmlPath)) {
  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  const assetRefs = new Set();

  for (const match of html.matchAll(/(?:src|href)=["']([^"']+\.js)["']/g)) {
    const ref = match[1];
    if (!ref) {
      continue;
    }
    const assetsIndex = ref.lastIndexOf('assets/');
    if (assetsIndex === -1) {
      continue;
    }
    assetRefs.add(ref.slice(assetsIndex));
  }

  if (assetRefs.size === 0) {
    console.error(
      'Production bundle isolation check FAILED: no assets/*.js bundle references found in dist/index.html',
    );
    process.exit(1);
  }

  const bundleViolations = [];
  for (const relAsset of assetRefs) {
    const assetPath = path.join(distDir, relAsset);
    if (!fs.existsSync(assetPath)) {
      continue;
    }
    const bundleContent = fs.readFileSync(assetPath, 'utf8');
    for (const forbidden of FORBIDDEN_BUNDLE_STRINGS) {
      if (bundleContent.includes(forbidden)) {
        bundleViolations.push({ asset: relAsset, forbidden });
      }
    }
  }

  if (bundleViolations.length > 0) {
    console.error('Production bundle isolation check FAILED:');
    for (const v of bundleViolations) {
      console.error(`  - ${v.asset} contains "${v.forbidden}"`);
    }
    process.exit(1);
  }

  console.log(
    `Production isolation OK: verified ${assetRefs.size} entry/preloaded bundle chunk(s) and all non-demo sources.`,
  );
} else {
  console.log('Production source isolation OK (dist/index.html not built yet).');
}
