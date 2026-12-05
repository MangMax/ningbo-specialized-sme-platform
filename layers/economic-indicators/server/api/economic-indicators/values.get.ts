import { paging, indicatorInput } from '../../utils/indicator-input'
import { adoptedValues } from '../../utils/adopted-list'

defineRouteMeta({ openAPI: {
  "tags": [
    "经济指标"
  ],
  "summary": "分页读取当前采用的年度指标",
  "parameters": [
    { name: 'enterpriseId', in: 'query', schema: { type: 'integer' } },
    { name: 'metric', in: 'query', schema: { type: 'string', enum: ['revenue', 'mainRevenue', 'rdExpense', 'rdStaff', 'assets', 'rdRatio'] } },
    { name: 'year', in: 'query', schema: { type: 'integer' } },
    { name: 'name', in: 'query', description: '企业名称包含文字', schema: { type: 'string' } },
    { name: 'kind', in: 'query', schema: { type: 'string', enum: ['exact', 'interval', 'missing', 'unavailable'] } },
    { name: 'min', in: 'query', description: '已采用值下限（含），指定指标，金额以万元计，区间须整体满足。', schema: { type: 'string' } },
    { name: 'max', in: 'query', description: '已采用值上限（含），指定指标，金额以万元计，区间须整体满足。', schema: { type: 'string' } },
    { name: 'sort', in: 'query', description: '按优先级排列 field:asc/desc，以逗号分隔。字段 name、metric、year、basis、amount；空值最后；按 amount 排序必须指定 metric。', schema: { type: 'string' } },
    { name: 'basis', in: 'query', schema: { type: 'string' } },
    {
      "in": "query",
      "name": "page",
      "required": false,
      "schema": {
        "type": "integer"
      }
    },
    {
      "in": "query",
      "name": "limit",
      "required": false,
      "schema": {
        "type": "integer",
        "maximum": 100
      }
    }
  ],
  "responses": {
    "200": {
      "description": "分页读取当前采用的年度指标"
    }
  }
} })

export default defineEventHandler(event => {
  const input = indicatorInput(paging, getQuery(event))
  return adoptedValues(input)
})
