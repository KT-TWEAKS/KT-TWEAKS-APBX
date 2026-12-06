import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

const config = JSON.parse(await readFile('vercel.json', 'utf8'));
const headers = new Map(config.headers.find(({ source }) => source === '/(.*)').headers.map(({ key, value }) => [key.toLowerCase(), value]));
assert.equal(headers.get('x-frame-options'), 'DENY');
assert.match(headers.get('content-security-policy'), /(?:^|;\s*)frame-ancestors 'none'(?:;|$)/);
assert.match(headers.get('permissions-policy'), /camera=\(\).*microphone=\(\).*geolocation=\(\)/);

const routes = (await readdir('dist', { recursive: true })).filter((file) => file.endsWith('.html'));
assert.ok(routes.length >= 6, 'build must include all public routes');
for (const route of routes) {
  const html = await readFile(`dist/${route}`, 'utf8');
  const meta = html.match(/<meta\b(?=[^>]*http-equiv="content-security-policy")(?=[^>]*content="([^"]+)")[^>]*>/i);
  assert.ok(meta, `${route}: no CSP metadata`);
  const policy = meta[1]
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'")
    .replaceAll('&apos;', "'");
  const directives = new Map(policy.split(';').map((value) => value.trim()).filter(Boolean).map((value) => {
    const [name, ...sources] = value.split(/\s+/);
    return [name, sources];
  }));
  for (const directive of ['default-src','base-uri','object-src','form-action','connect-src','script-src-attr','style-src-attr']) {
    assert.deepEqual(directives.get(directive), ["'none'"], `${route}: ${directive}`);
  }
  for (const directive of ['script-src','style-src']) {
    const sources = directives.get(directive);
    assert.ok(sources.includes("'self'"), `${route}: ${directive} missing self`);
    assert.equal(sources.some((value) => !/^'(?:self|sha(?:256|384|512)-[A-Za-z0-9+/=]+)'$/.test(value)), false, `${route}: ${directive} has an unrecognized source`);
  }
  for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc=/.test(attributes)) continue;
    assert.ok(directives.get('script-src').some((source) => {
      const algorithm = source.match(/^'(sha(?:256|384|512))-/)?.[1];
      return algorithm && source === `'${algorithm}-${createHash(algorithm).update(body).digest('base64')}'`;
    }), `${route}: unapproved inline script`);
  }
}
console.log(`Verified browser security policies for ${routes.length} built APBX pages.`);
