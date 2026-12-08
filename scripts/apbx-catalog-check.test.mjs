import {test} from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assetIdentity, inspectCatalog, checkReleaseMetadata } from './apbx-catalog-check.mjs';

const NOW='2026-12-08T12:00:00.000Z';
const SHA='a'.repeat(64);
const TAG='apbx-fixture-v1.2';
const LINK='https://github.com/KT-TWEAKS/KT-TWEAKS-APBX/releases/download/'+TAG+'/Fixture%20Test.apbx';
const fixture=()=>({schemaVersion:2,updatedAt:NOW,changes:[],playbooks:[{
  productCode:'Fixture',name:'Fixture',version:'1.2',verified:true,storage:'release',
  verifiedAt:NOW,publishedAt:NOW,sha256:SHA,downloadUrl:LINK,analysis:{sizeBytes:12,sha256:SHA.toUpperCase()},
}]});

test('accepts the empty catalog and valid release fixture',()=>{
  assert.deepEqual(inspectCatalog({...fixture(),playbooks:[]}),{errors:[],assets:[]});
  assert.deepEqual(inspectCatalog(fixture()).errors,[]);
  assert.deepEqual(assetIdentity(LINK),{tag:TAG,filename:'Fixture Test.apbx'});
});
test('rejects duplicate IDs or hashes, missing approval and malformed metadata',()=>{
  const x=fixture();
  x.playbooks.push({...x.playbooks[0],productCode:'fixture',verified:false,version:'../1',analysis:{sizeBytes:-1,sha256:'no'}});
  assert.equal(inspectCatalog(x).errors.length,7);
  assert.equal(inspectCatalog({...x,schemaVersion:1}).errors.length,1);
  x.playbooks[0].sha256={toLowerCase:7};
  assert.match(inspectCatalog(x).errors[0],/SHA-256 inválido/);
});
test('official release URL policy refuses unrelated downloads and invalid assets',()=>{
  assert.equal(assetIdentity(LINK.replace('github.com','example.org')),null);
  assert.equal(assetIdentity(LINK+'?q=1'),null);
  assert.equal(assetIdentity(LINK.replace('Fixture%20','some%2f')),null);
  assert.equal(assetIdentity(LINK.replace('.apbx','.zip')),null);
});
test('release check verifies hash and known size without downloading packages',async()=>{
  const assets=inspectCatalog(fixture()).assets;
  const record={tag_name:TAG,draft:false,assets:[{name:'Fixture Test.apbx',state:'uploaded',size:12,digest:'sha256:'+SHA}]};
  let fetches=0;
  assert.deepEqual(await checkReleaseMetadata([...assets,...assets],async()=>{fetches++;return record;}),[]);
  assert.equal(fetches,1);
  assert.equal((await checkReleaseMetadata(assets,async()=>({...record,assets:[{...record.assets[0],digest:null,size:13}]}))).length,2);
  assert.equal((await checkReleaseMetadata(assets,async()=>({...record,draft:true}))).length,1);
  assert.equal((await checkReleaseMetadata(assets,async()=>{throw Error('offline');})).length,1);
});
test('publisher catalog updater creates and replaces a fixture on a temporary copy only',async()=>{
  const temp=await mkdtemp(join(tmpdir(),'apbx-test-'));
  try {
    const manifest=join(temp,'manifest.json'), catalog=join(temp,'catalog.json');
    const updater=fileURLToPath(new URL('../.github/scripts/update-upload-catalog.mjs',import.meta.url));
    await writeFile(catalog,JSON.stringify({...fixture(),playbooks:[]}));
    const candidate={productCode:'Fixture',name:'Fixture',version:'1.2',sha256:SHA,analysis:{sizeBytes:12}};
    async function publishMetadata(metadata,url) {
      await writeFile(manifest,JSON.stringify(metadata));
      execFileSync(process.execPath,[updater,manifest,url,'release',catalog]);
      return JSON.parse(await readFile(catalog,'utf8'));
    }
    const first=await publishMetadata(candidate,LINK);
    assert.deepEqual(inspectCatalog(first).errors,[]);
    assert.equal(first.changes[0].type,'published');
    const second=await publishMetadata({...candidate,version:'1.3',sha256:'b'.repeat(64)},LINK.replace('v1.2','v1.3'));
    assert.deepEqual(inspectCatalog(second).errors,[]);
    assert.equal(second.playbooks.length,1);
    assert.equal(second.playbooks[0].version,'1.3');
    assert.equal(second.playbooks[0].publishedAt,first.playbooks[0].publishedAt);
    assert.equal(second.changes[0].type,'updated');
  } finally { await rm(temp,{recursive:true,force:true}); }
});
