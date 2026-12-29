import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain script, run by the Dockerfile
import { notAllowed } from '../check-licences.mjs';

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as Record<string, never>;
type Pack = { version: string; license?: string };

describe('licences of what the scanner image installs', () => {
  const rules = read('../licences.json') as unknown as { allowed: string[]; exceptions: Record<string, string>[] };
  const libvips = { name: '@img/sharp-libvips-linuxmusl-x64', licence: 'LGPL-3.0-or-later' };

  it('stops at a licence that is not permissive, until an exception is filled in', () => {
    const packs = [{ name: 'sharp', licence: 'Apache-2.0' }, libvips, { name: 'both', licence: 'Apache-2.0 AND LGPL-3.0-or-later' }, { name: 'silent', licence: 'none stated' }];
    expect(notAllowed(packs, { ...rules, exceptions: [] }).map((p: { name: string }) => p.name)).toEqual([libvips.name, 'both', 'silent']);
    const approved = { package: libvips.name, licence: libvips.licence, approvedBy: 'owner', date: '2027-01-01', reason: 'used on our own server' };
    expect(notAllowed([libvips], { ...rules, exceptions: [approved] })).toEqual([]);
    expect(notAllowed([libvips], { ...rules, exceptions: [{ ...approved, approvedBy: '' }] })).toHaveLength(1);
  });

  it('passes for what the image keeps: the one approved package, and the unused WebAssembly copy taken out', () => {
    const lock = read('../image/package-lock.json') as unknown as { packages: Record<string, Pack> };
    const kept = Object.entries(lock.packages)
      .map(([path, pack]) => ({ name: path.replace('node_modules/', ''), licence: pack.license ?? 'none stated' }))
      .filter(({ name }) => name && !/^@img\/(?!colour|sharp-linuxmusl-x64|sharp-libvips-linuxmusl-x64)|^@emnapi|^tslib/.test(name));
    expect(kept.map((p) => p.name)).toContain(libvips.name);
    expect(notAllowed(kept, rules)).toEqual([]);
    expect(rules.exceptions.map((e) => e.package)).toEqual([libvips.name]);
    expect(readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')).toMatch(/rm -rf node_modules\/@img\/sharp-wasm32 node_modules\/@emnapi node_modules\/tslib/);
  });

  it('pins the same exact versions for the image as for the tests, and the document names every package', () => {
    const wanted = (read('../package.json') as { dependencies?: Record<string, string> }).dependencies;
    expect((read('../image/package.json') as { dependencies?: Record<string, string> }).dependencies).toEqual(wanted);
    const lock = read('../image/package-lock.json') as unknown as { packages: Record<string, Pack> };
    const doc = readFileSync(new URL('../../../docs/SCANNER_LICENCES.md', import.meta.url), 'utf8');
    for (const [name, version] of Object.entries(wanted ?? {})) expect(lock.packages[`node_modules/${name}`]?.version).toBe(version);
    for (const [path, pack] of Object.entries(lock.packages)) {
      const name = path.replace('node_modules/', '');
      if (name && !/^@img\/(?!colour|sharp-linuxmusl-x64|sharp-libvips-linuxmusl-x64)|^@emnapi|^tslib/.test(name)) expect(doc).toContain(`${name} | ${pack.version}`);
    }
  });
});
