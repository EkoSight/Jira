/**
 * The WhatsApp Web extension as a .zip, built from apps/whatsapp-extension
 * for this TaskFlow server: the server's address goes into the manifest's
 * host permissions (so the extension may reach this server and nothing else
 * besides web.whatsapp.com) and into its defaults. Tests and fixtures stay out.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { notFound } from '../../lib/errors.js';
import { makeZip } from '../../lib/zip.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const extensionDir = () => process.env.WA_EXTENSION_DIR || path.resolve(here, '../../../../apps/whatsapp-extension');

const SHIPPED = /^(manifest\.json|[a-z]+(-[a-z]+)*\.js|[a-z]+\.html|[a-z]+\.css|icons\/[a-z0-9-]+\.png|vendor\/(wa-js\.js|LICENSE|THIRD-PARTY\.txt|README\.md))$/;

function listFiles(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) { if (e.name === 'icons' || e.name === 'vendor') out.push(...listFiles(dir, rel)); } else if (SHIPPED.test(rel)) out.push(rel);
  }
  return out.sort();
}

/** apiBase: the address the extension calls, e.g. https://taskflow.example.com/api/taskflow */
export function extensionPackage(apiBase) {
  const dir = extensionDir();
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) throw notFound('The WhatsApp Web extension is not on this server');
  const origin = new URL(apiBase).origin;
  const files = listFiles(dir).map((name) => {
    let data = fs.readFileSync(path.join(dir, name));
    if (name === 'manifest.json') {
      const m = JSON.parse(data.toString('utf8'));
      m.host_permissions = ['https://web.whatsapp.com/*', `${origin}/*`];
      data = Buffer.from(JSON.stringify(m, null, 2));
    }
    if (name === 'defaults.js') {
      data = Buffer.from(data.toString('utf8').replace(/export const DEFAULT_API_BASE = [^;]*;/, `export const DEFAULT_API_BASE = ${JSON.stringify(apiBase)};`));
    }
    return { name, data };
  });
  const version = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).version;
  return { zip: makeZip(files), version, fileName: `taskflow-whatsapp-web-${version}.zip` };
}
