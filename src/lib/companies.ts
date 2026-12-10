/**
 * Indice aziende — risoluzione build-time del campo `operator` dei siti.
 *
 * Fonte curata: data/curated/companies.json (id, name, kind, aliases).
 * Siti: public/data/*.geojson (dataset pubblicato, curati + import automatici).
 *
 * Regola: le stringhe `operator` dei siti importati possono restare non
 * risolte (sono centinaia di nomi OSM/WRI). Le stringhe dei siti curati
 * devono invece risolversi: vengono segnalate via `curatedUnattributed`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface CompanyEntry {
  id: string;
  name: string;
  kind: string;
  aliases: string[];
  note_it?: string;
  note_en?: string;
}

interface CompanyIndex {
  version: string;
  kinds: string[];
  companies: CompanyEntry[];
}

export interface SiteStub {
  id: string;
  name: string;
  type: string;
  subtype: string;
  country: string;
  city: string;
}

export interface CompanyAggregate {
  id: string;
  name: string;
  kind: string;
  note_it?: string;
  note_en?: string;
  total: number;
  curated: number;
  imported: number;
  byType: Record<string, number>;
  countries: string[];
  curatedSites: SiteStub[];
}

export interface UnmatchedOperator {
  operator: string;
  count: number;
  curated: boolean;
}

export interface CompaniesReport {
  version: string;
  kinds: string[];
  companies: CompanyAggregate[];
  totals: {
    sites: number;
    attributed: number;
    unattributed: number;
    curatedSites: number;
    curatedAttributed: number;
    curatedUnattributed: number;
  };
  unmatched: UnmatchedOperator[];
}

const SITE_FILES = [
  'data_centers.geojson',
  'energy_plants.geojson',
  'raw_materials.geojson',
  'grid_nodes.geojson'
] as const;

type Feature = {
  properties?: Record<string, unknown>;
};

function loadIndex(): CompanyIndex {
  const raw = readFileSync(join(process.cwd(), 'data/curated/companies.json'), 'utf8');
  return JSON.parse(raw) as CompanyIndex;
}

function loadLayer(name: string): Feature[] {
  try {
    const raw = readFileSync(join(process.cwd(), 'public/data', name), 'utf8');
    const fc = JSON.parse(raw) as { features?: Feature[] };
    return fc.features ?? [];
  } catch {
    return [];
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function getCompaniesReport(): CompaniesReport {
  const index = loadIndex();

  // alias (stringa operatore esatta) → id aziende
  const aliasToIds = new Map<string, string[]>();
  for (const company of index.companies) {
    for (const alias of company.aliases) {
      const list = aliasToIds.get(alias);
      if (list) list.push(company.id);
      else aliasToIds.set(alias, [company.id]);
    }
  }

  const aggregates = new Map<string, CompanyAggregate>();
  for (const company of index.companies) {
    aggregates.set(company.id, {
      id: company.id,
      name: company.name,
      kind: company.kind,
      note_it: company.note_it,
      note_en: company.note_en,
      total: 0,
      curated: 0,
      imported: 0,
      byType: {},
      countries: [],
      curatedSites: []
    });
  }

  const unmatched = new Map<string, UnmatchedOperator>();
  const totals = {
    sites: 0,
    attributed: 0,
    unattributed: 0,
    curatedSites: 0,
    curatedAttributed: 0,
    curatedUnattributed: 0
  };

  for (const file of SITE_FILES) {
    for (const feature of loadLayer(file)) {
      const props = feature.properties || {};
      const operator = str(props.operator);
      const curated = !props.import_source;
      totals.sites += 1;
      if (curated) totals.curatedSites += 1;

      const ids = operator ? aliasToIds.get(operator) : undefined;

      if (!ids || ids.length === 0) {
        totals.unattributed += 1;
        if (curated) totals.curatedUnattributed += 1;
        const key = operator || '(senza operatore)';
        const entry = unmatched.get(key) || { operator: key, count: 0, curated: false };
        entry.count += 1;
        entry.curated = entry.curated || curated;
        unmatched.set(key, entry);
        continue;
      }

      totals.attributed += 1;
      if (curated) totals.curatedAttributed += 1;

      const type = str(props.type) || file.replace('.geojson', '');
      const country = str(props.country);
      const stub: SiteStub = {
        id: str(props.id),
        name: str(props.name),
        type,
        subtype: str(props.subtype),
        country,
        city: str(props.city)
      };

      for (const id of ids) {
        const agg = aggregates.get(id);
        if (!agg) continue;
        agg.total += 1;
        if (curated) agg.curated += 1;
        else agg.imported += 1;
        agg.byType[type] = (agg.byType[type] || 0) + 1;
        if (country && !agg.countries.includes(country)) agg.countries.push(country);
        if (curated) agg.curatedSites.push(stub);
      }
    }
  }

  const companies = [...aggregates.values()]
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  return {
    version: index.version,
    kinds: index.kinds,
    companies,
    totals,
    unmatched: [...unmatched.values()].sort((a, b) => b.count - a.count || a.operator.localeCompare(b.operator))
  };
}
