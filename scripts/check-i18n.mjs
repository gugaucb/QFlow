import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const localesRoot = path.join(repoRoot, 'apps', 'web', 'src', 'i18n', 'locales');

const PRIMARY_LOCALE = 'en';
const LOCALES = ['en', 'pt-BR', 'es', 'zh-CN'];
const NAMESPACES = [
  'admin',
  'auth',
  'celular',
  'common',
  'demo',
  'errors',
  'mesa',
  'noc',
  'org',
  'platform',
  'totem',
  'tv',
];

const PLURAL_SUFFIX_RE = /^(.+)_(zero|one|two|few|many|other)$/;
const PLACEHOLDER_RE = /\{\{\s*([^},\s]+)(?:,[^}]*)?\s*\}\}/g;

function flattenJson(obj, prefix = '', out = new Map(), errors = [], context = '') {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    errors.push(`[${context}] ${prefix || '<root>'}: expected plain JSON object`);
    return out;
  }
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      flattenJson(value, fullKey, out, errors, context);
    } else if (typeof value === 'string') {
      out.set(fullKey, value);
    } else {
      errors.push(`[${context}] ${fullKey}: expected string value, got ${value === null ? 'null' : typeof value}`);
    }
  }
  return out;
}

function extractPlaceholders(text) {
  const names = new Set();
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    if (match[1]) {
      names.add(match[1]);
    }
  }
  return [...names].sort();
}

function sameList(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function collectPluralBases(flatMap) {
  const bases = new Map();
  for (const key of flatMap.keys()) {
    const m = key.match(PLURAL_SUFFIX_RE);
    if (!m) continue;
    const base = m[1];
    const suffix = m[2];
    if (!bases.has(base)) {
      bases.set(base, new Set());
    }
    bases.get(base).add(suffix);
  }
  return bases;
}

function readCatalog(locale, ns, errors) {
  const filePath = path.join(localesRoot, locale, `${ns}.json`);
  if (!fs.existsSync(filePath)) {
    errors.push(`[${locale}/${ns}] Missing catalog file: ${path.relative(repoRoot, filePath)}`);
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    errors.push(`[${locale}/${ns}] Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
  return flattenJson(parsed, '', new Map(), errors, `${locale}/${ns}`);
}

const errors = [];
let totalKeysChecked = 0;

// Ensure no unexpected namespace files linger outside the declared list
for (const locale of LOCALES) {
  const localeDir = path.join(localesRoot, locale);
  if (!fs.existsSync(localeDir)) {
    errors.push(`[${locale}] Missing locale directory: ${path.relative(repoRoot, localeDir)}`);
    continue;
  }
  const files = fs.readdirSync(localeDir).filter((f) => f.endsWith('.json'));
  for (const file of files) {
    const ns = file.slice(0, -'.json'.length);
    if (!NAMESPACES.includes(ns)) {
      errors.push(`[${locale}/${ns}] Unexpected catalog file not listed in NAMESPACES`);
    }
  }
}

for (const ns of NAMESPACES) {
  const catalogs = new Map();
  for (const locale of LOCALES) {
    const flat = readCatalog(locale, ns, errors);
    if (flat) {
      catalogs.set(locale, flat);
    }
  }

  const primary = catalogs.get(PRIMARY_LOCALE);
  if (!primary) {
    continue;
  }

  const primaryPluralBases = collectPluralBases(primary);

  // Check primary empty values
  for (const [key, value] of primary.entries()) {
    totalKeysChecked += 1;
    if (value.trim() === '') {
      errors.push(`[${PRIMARY_LOCALE}/${ns}] ${key}: empty translation string`);
    }
  }

  for (const locale of LOCALES) {
    const current = catalogs.get(locale);
    if (!current) continue;

    // 1. Empty string check across all locales
    for (const [key, value] of current.entries()) {
      if (locale !== PRIMARY_LOCALE && value.trim() === '') {
        errors.push(`[${locale}/${ns}] ${key}: empty translation string`);
      }
    }

    // 2. pt-BR explicit _zero requirement for every pluralized key (_one / _other)
    if (locale === 'pt-BR') {
      const ptPluralBases = collectPluralBases(current);
      for (const [base, suffixes] of ptPluralBases.entries()) {
        if ((suffixes.has('one') || suffixes.has('other')) && !suffixes.has('zero')) {
          errors.push(`[pt-BR/${ns}] ${base}_zero: missing explicit _zero plural form (CLDR classifies 0 as "one" in pt-BR)`);
        }
      }
    }

    if (locale === PRIMARY_LOCALE) continue;

    // 3. Missing keys relative to primary (`en`)
    for (const key of primary.keys()) {
      const pluralMatch = key.match(PLURAL_SUFFIX_RE);
      if (pluralMatch) {
        const suffix = pluralMatch[2];
        // Legitimate CLDR omissions:
        // - zh-CN has only `other` (plus optional `_zero`)
        // - `_zero` / `_many` are optional outside pt-BR
        if (locale === 'zh-CN' && (suffix === 'one' || suffix === 'two' || suffix === 'few' || suffix === 'many')) {
          continue;
        }
        if (suffix === 'zero' || suffix === 'many') {
          continue;
        }
      }
      if (!current.has(key)) {
        errors.push(`[${locale}/${ns}] ${key}: missing key (present in ${PRIMARY_LOCALE})`);
      }
    }

    // 4. Orphan keys not present in primary (`en`) — allow legitimate CLDR `_zero`/`_many` for existing plural families
    for (const key of current.keys()) {
      if (primary.has(key)) continue;
      const pluralMatch = key.match(PLURAL_SUFFIX_RE);
      if (
        pluralMatch &&
        (pluralMatch[2] === 'zero' || pluralMatch[2] === 'many') &&
        primaryPluralBases.has(pluralMatch[1])
      ) {
        continue;
      }
      errors.push(`[${locale}/${ns}] ${key}: orphan key (not present in ${PRIMARY_LOCALE})`);
    }

    // 5. Placeholder parity (`{{var}}`)
    for (const [key, value] of current.entries()) {
      const primaryValue = primary.get(key);
      if (primaryValue !== undefined) {
        const expectedPh = extractPlaceholders(primaryValue);
        const actualPh = extractPlaceholders(value);
        if (!sameList(expectedPh, actualPh)) {
          errors.push(
            `[${locale}/${ns}] ${key}: placeholder mismatch (expected [${expectedPh.join(', ')}], got [${actualPh.join(', ')}])`,
          );
        }
        continue;
      }

      // For allowed CLDR `_zero`/`_many` additions absent in `en`, disallow unknown placeholders
      const pluralMatch = key.match(PLURAL_SUFFIX_RE);
      if (pluralMatch && primaryPluralBases.has(pluralMatch[1])) {
        const familyUnion = new Set();
        for (const suffix of primaryPluralBases.get(pluralMatch[1])) {
          const val = primary.get(`${pluralMatch[1]}_${suffix}`);
          if (val !== undefined) {
            for (const ph of extractPlaceholders(val)) {
              familyUnion.add(ph);
            }
          }
        }
        const actualPh = extractPlaceholders(value);
        for (const ph of actualPh) {
          if (!familyUnion.has(ph)) {
            errors.push(
              `[${locale}/${ns}] ${key}: unexpected placeholder {{${ph}}} not in ${PRIMARY_LOCALE} plural family`,
            );
          }
        }
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`i18n parity check FAILED (${errors.length} issue(s)):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `i18n parity check OK: ${NAMESPACES.length} namespaces × ${LOCALES.length} locales (${totalKeysChecked} primary keys validated).`,
);
