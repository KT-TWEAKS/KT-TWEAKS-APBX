import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface Analysis {
  severity?: string;
  supportedBuilds?: string[];
  sizeBytes?: number;
  totalActions?: number;
  totalFiles?: number;
  networkRequired?: number;
  riskScore?: number;
}

export interface Playbook {
  productCode: string;
  name: string;
  author?: string;
  version: string;
  description?: string;
  category?: string;
  tags?: string[];
  verified: boolean;
  publishedAt?: string;
  sha256: string;
  downloadUrl: string;
  website?: string;
  publicNotes?: string;
  analysis?: Analysis;
}

interface Change {
  id?: string;
  productCode: string;
  name?: string;
  version?: string;
  date?: string;
  type?: string;
  summary?: string;
}

const catalog = JSON.parse(readFileSync(resolve('public/catalog.json'), 'utf8')) as {
  playbooks?: Playbook[];
  changes?: Change[];
  updatedAt?: string;
};

const downloadPrefix = 'https://github.com/KT-TWEAKS/KT-TWEAKS-APBX/releases/download/';
export const playbooks = (catalog.playbooks ?? []).filter((item) => item.verified && item.downloadUrl?.startsWith(downloadPrefix) && /^[\da-f]{64}$/i.test(item.sha256));
export const changes = Array.isArray(catalog.changes) ? catalog.changes : [];
export const catalogDate = catalog.updatedAt;
export const categoryLabels: Record<string,string> = { gaming: 'Jogos', performance: 'Desempenho', balanced: 'Balanceado', privacy: 'Privacidade', lightweight: 'Leve' };
export const severityLabels: Record<string,string> = { ok: 'Baixo', low: 'Baixo', medium: 'Médio', high: 'Alto', critical: 'Crítico' };
export const buildList = (item: Playbook) => [...new Set((item.analysis?.supportedBuilds ?? []).map(String).filter((value) => /^\d+$/.test(value)))].sort((a, b) => +b - +a);
export const categories = [...new Set(playbooks.map((item) => item.category ?? 'balanced'))];
export const builds = [...new Set(playbooks.flatMap(buildList))].sort((a, b) => +b - +a);
export const integer = (number?: number) => Number.isFinite(number) ? new Intl.NumberFormat('pt-BR').format(number!) : 'Não informado';
export const risk = (item: Playbook) => severityLabels[item.analysis?.severity ?? ''] ?? 'Não informado';
export function size(bytes?: number) {
  if (!bytes || bytes < 0) return 'Não informado';
  if (bytes >= 1024 ** 2) return `${(bytes / (1024 ** 2)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
  return `${(bytes / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} KB`;
}
export function dateLabel(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Data não informada';
  return new Intl.DateTimeFormat('pt-BR', {dateStyle:'medium', timeZone:'UTC'}).format(new Date(value));
}
export function descriptionOf(item: Playbook) {
  const description = item.description ?? '';
  const notice = /critical|crítico|documentation|documentação|read .* first|leia .* antes/i.test(description);
  const doc = description.match(/https:\/\/[^\s|│╮╰]+/i)?.[0]?.replace(/[),.;:]+$/, '');
  const page = doc || item.website;
  const summary = description.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !/[╭╮╰╯⚠]/.test(line) && !/https?:\/\/|read .* first|leia .* antes/i.test(line)).join(' ');
  return { notice, page: page && /^https:\/\//i.test(page) ? page : null, summary: summary || 'Playbook com release publicada no catálogo.' };
}
