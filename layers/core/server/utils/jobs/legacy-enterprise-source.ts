import { withLegacyEnterpriseSource } from './legacy-mysql'

export interface LegacyEnterpriseRow {
  credit_code: string | null
  enterprise_name: string | null
  county: string | null
  region: string | null
  industry_code: string | null
  registered_place: string | null
}

export function readLegacyEnterpriseSource(signal: AbortSignal) {
  return withLegacyEnterpriseSource(signal, query =>
    query<LegacyEnterpriseRow>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */ credit_code, enterprise_name, county,
      region, industry_code, registered_place FROM enterprise_zjtx_summary ORDER BY id`))
}
