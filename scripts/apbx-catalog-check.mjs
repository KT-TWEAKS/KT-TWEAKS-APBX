const OFFICIAL_REPO = 'KT-TWEAKS/KT-TWEAKS-APBX';
const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$/;
const DIGEST = /^[a-f0-9]{64}$/i;
const MAX_BYTES = 512 * 1024 * 1024;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
const validId = (value, re) => typeof value === 'string' && re.test(value) && !value.includes('..');

export function assetIdentity(raw) {
  if (typeof raw !== 'string' || raw.length > 1024 || /[\s\\\x00-\x1f]/u.test(raw)) return null;
  const m = raw.match(/^https:\/\/github\.com\/KT-TWEAKS\/KT-TWEAKS-APBX\/releases\/download\/([^/?#]+)\/([^/?#]+)$/);
  if (!m) return null;
  try {
    const [tag, filename] = m.slice(1).map(decodeURIComponent);
    if (!/^apbx-[a-z0-9][a-z0-9._-]{1,150}$/i.test(tag) || tag.includes('..') || !/^[^/\\\x00-\x1f]{1,240}\.apbx$/iu.test(filename)) return null;
    return {tag, filename};
  } catch { return null; }
}

export function inspectCatalog(catalog) {
  const errors = [], assets = [];
  if (!object(catalog) || catalog.schemaVersion !== 2 || !Array.isArray(catalog.playbooks) || !Array.isArray(catalog.changes)) {
    return { errors: ['Catálogo inválido: esperado schemaVersion 2 e listas playbooks/changes.'], assets };
  }
  if (!timestamp(catalog.updatedAt)) errors.push('updatedAt inválido.');
  const codes=new Set(), hashes=new Set(), urls=new Set(), changeIds=new Set();
  for (const [i,p] of catalog.playbooks.entries()) {
    const where='playbooks[' + i + ']';
    const fail=message=>errors.push(where + ': ' + message);
    if (!object(p)) { fail('registro inválido'); continue; }
    if (!validId(p.productCode,CODE)) fail('ProductCode inválido');
    else if (codes.has(p.productCode.toLowerCase())) fail('ProductCode duplicado (ignora maiúsculas)');
    else codes.add(p.productCode.toLowerCase());
    if (typeof p.name!=='string' || !p.name.trim()) fail('nome ausente');
    if (!validId(p.version,VERSION)) fail('versão inválida');
    if (p.verified!==true || p.storage!=='release') fail('apenas APBX aprovados em Releases pertencem ao catálogo');
    if (!timestamp(p.publishedAt) || !timestamp(p.verifiedAt)) fail('datas de publicação ou verificação inválidas');
    const hash=typeof p.sha256==='string' && DIGEST.test(p.sha256) ? p.sha256.toLowerCase() : null;
    if (!hash) fail('SHA-256 inválido');
    else if (hashes.has(hash)) fail('SHA-256 duplicado');
    else hashes.add(hash);
    const a=assetIdentity(p.downloadUrl);
    if (!a) fail('link de pacote não aponta para uma Release oficial');
    else {
      const key=a.tag+'/'+a.filename;
      if (urls.has(key)) fail('asset duplicado');
      urls.add(key);
      assets.push({...a, where, hash, bytes:p.analysis?.sizeBytes});
    }
    if (p.analysis?.sha256 != null && (typeof p.analysis.sha256 !== 'string' || p.analysis.sha256.toLowerCase()!==hash)) fail('SHA-256 da análise não corresponde ao arquivo');
    if (p.analysis?.sizeBytes != null && (!Number.isSafeInteger(p.analysis.sizeBytes) || p.analysis.sizeBytes<0 || p.analysis.sizeBytes>MAX_BYTES)) fail('tamanho informado na análise é inválido');
  }
  for (const [i,p] of catalog.changes.entries()) {
    const where='changes['+i+']';
    if (!object(p) || typeof p.id!=='string' || !p.id.trim() || !validId(p.productCode,CODE) || !validId(p.version,VERSION) || !timestamp(p.date) || typeof p.type!=='string' || !p.type.trim()) {
      errors.push(where+': evento inválido'); continue;
    }
    if (changeIds.has(p.id)) errors.push(where+': evento duplicado');
    changeIds.add(p.id);
  }
  return {errors,assets};
}

export async function checkReleaseMetadata(assets, lookup) {
  const errors=[], releases=new Map();
  for (const a of assets) {
    if (!releases.has(a.tag)) {
      try { releases.set(a.tag,await lookup(a.tag)); }
      catch { releases.set(a.tag,null); }
    }
    const release=releases.get(a.tag);
    if (!release || release.draft !== false || release.tag_name!==a.tag || !Array.isArray(release.assets)) {
      errors.push(a.where+': não foi possível confirmar a Release pública'); continue;
    }
    const candidates=release.assets.filter(asset=>asset?.name===a.filename);
    const found=candidates.length===1?candidates[0]:null;
    if (!found || found.state!=='uploaded' || !Number.isSafeInteger(found.size) || found.size<1 || found.size>MAX_BYTES) {
      errors.push(a.where+': asset ausente ou com tamanho inválido'); continue;
    }
    if (typeof found.digest!=='string' || found.digest.toLowerCase()!=='sha256:'+a.hash) errors.push(a.where+': SHA-256 do asset diverge ou não foi fornecido pelo GitHub');
    if (a.bytes>0 && found.size!==a.bytes) errors.push(a.where+': tamanho do asset diverge da análise');
  }
  return errors;
}

export function githubMetadataLookup(fetchFn, token) {
  return async tag=>{
    const headers={Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'kt-apbx-catalog-test'};
    if (token) headers.Authorization='Bearer '+token;
    const res=await fetchFn('https://api.github.com/repos/'+OFFICIAL_REPO+'/releases/tags/'+encodeURIComponent(tag),{
      headers, redirect:'error', signal:AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('GitHub metadata unavailable');
    return res.json();
  };
}
