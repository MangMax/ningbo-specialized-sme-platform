import { withLegacyEnterpriseSource } from '../../../core/server/public'
import { indicatorSourceColumns, type IndicatorSourceRow } from './source-observations'

const projection = indicatorSourceColumns.map(column => '`' + column + '`').join(', ')

export function readIndicatorSource(signal: AbortSignal) {
  return withLegacyEnterpriseSource(signal, query => query<IndicatorSourceRow>(
    `SELECT /*+ MAX_EXECUTION_TIME(25000) */ id, credit_code, ${projection} FROM enterprise_zjtx_summary ORDER BY id`))
}
