import type { PlatformFilterOptionsQuery } from './filter-options'

export type ArchiveSource = PlatformFilterOptionsQuery['source']
export type ArchiveView = 'records' | 'isolated'
export type ArchiveSort = { field: string; direction: 'asc' | 'desc' }

const declaration = { titleRaw: '称号', declareKind: '事项', declarationYear: '年度', status: '状态', appliedAt: '申报时间', capturedAt: '最近采集' }
const process = { titleRaw: '称号', declareKind: '事项', businessYear: '业务年', status: '状态', batch: '批次', appliedAt: '办理时间' }
const observation = { relationId: '原行 / 查询', nameRaw: '企业原值' }
const reason = { reason: '隔离原因' }

const columns = {
  declarations: {
    records: { enterprise: '企业', ...declaration },
    isolated: { ...observation, ...declaration, capturedAt: '采集', ...reason },
  },
  'business-processes': {
    records: { enterprise: '企业', ...process },
    isolated: { ...observation, ...process, capturedAt: '采集', ...reason },
  },
  'recognized-directory': {
    records: { enterprise: '企业', validityDateRaw: '有效期', maintenanceBatch: '维护批次', district: '属地', titleRaw: '称号' },
    isolated: { ...observation, titleRaw: '称号', capturedAt: '采集时间', ...reason },
  },
}

export function archiveColumns(source: ArchiveSource, view: ArchiveView): Record<string, string> {
  return columns[source][view]
}

export function parseArchiveSort(source: ArchiveSource, view: ArchiveView, sort?: string): ArchiveSort[] {
  if (sort === undefined) return []
  const fields = archiveColumns(source, view)
  const seen = new Set<string>()
  return sort.split(',').map(part => {
    const [field, direction, extra] = part.split(':')
    if (!field || !Object.hasOwn(fields, field) || seen.has(field) || extra !== undefined || (direction !== 'asc' && direction !== 'desc')) {
      throw Object.assign(new Error('Invalid platform archive sort'), { statusCode: 400 })
    }
    seen.add(field)
    return { field, direction }
  })
}
