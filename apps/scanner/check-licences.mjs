/**
 * Fails when a package in a node_modules folder has a licence that is not on the list in licences.json.
 * Run by the Dockerfile on exactly what goes into the image:  node check-licences.mjs node_modules
 * An exception is the owner's decision: { "package", "licence", "approvedBy", "date", "reason" }.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function findPackages(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.name.startsWith('@')) {
      found.push(...findPackages(path));
      continue;
    }
    const { name, version, license } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
    found.push({ name, version, licence: typeof license === 'string' ? license : 'none stated' });
    try {
      found.push(...findPackages(join(path, 'node_modules')));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return found;
}

/** Packages that are neither permissive nor approved. "A AND B" needs both parts allowed. */
export function notAllowed(packages, { allowed, exceptions }) {
  return packages.filter(({ name, licence }) =>
    !licence.replace(/[()]/g, '').split(' AND ').every((part) => allowed.includes(part))
    && !exceptions.some((e) => e.package === name && e.licence === licence && e.approvedBy && e.date && e.reason));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rules = JSON.parse(readFileSync(new URL('./licences.json', import.meta.url), 'utf8'));
  const packages = findPackages(process.argv[2] ?? 'node_modules');
  const bad = notAllowed(packages, rules);
  for (const p of packages) console.log(`${p.name} ${p.version}: ${p.licence}`);
  if (packages.length === 0 || bad.length > 0) {
    console.error(`\nNot permissive and not approved in licences.json: ${bad.map((p) => `${p.name} (${p.licence})`).join(', ') || 'no packages found'}`);
    process.exit(1);
  }
  console.log('Licences OK');
}
