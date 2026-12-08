import { readFile } from 'node:fs/promises';
import { inspectCatalog, checkReleaseMetadata, githubMetadataLookup } from './apbx-catalog-check.mjs';

const args=process.argv.slice(2);
if (args.some(arg=>arg!=='--releases')) throw new Error('Uso: node scripts/verify-apbx-catalog.mjs [--releases]');
const verifyReleases=args.includes('--releases');
const report=inspectCatalog(JSON.parse(await readFile(new URL('../public/catalog.json',import.meta.url),'utf8')));
let errors=report.errors;
if (verifyReleases && errors.length===0) {
  errors=await checkReleaseMetadata(report.assets,githubMetadataLookup(fetch,process.env.GH_TOKEN));
}
if (errors.length) {
  for (const error of errors) console.error(error);
  process.exitCode=1;
} else {
  console.log('Catálogo válido: '+report.assets.length+' APBX.');
  if (verifyReleases) {
    console.log(report.assets.length ? 'Metadados, tamanho declarado e SHA-256 das Releases confirmados.' : 'Catálogo vazio: nenhum asset para conferir.');
  }
}
