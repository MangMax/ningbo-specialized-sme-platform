import { paging, indicatorInput } from '../../utils/indicator-input'
import { adoptedValues } from '../../utils/indicator-store'

defineRouteMeta({ openAPI: {
  "tags": [
    "经济指标"
  ],
  "summary": "分页读取当前采用的年度指标",
  "parameters": [
    { name: 'enterpriseId', in: 'query', schema: { type: 'integer' } },
    { name: 'metric', in: 'query', schema: { type: 'string', enum: ['revenue', 'mainRevenue', 'rdExpense', 'rdStaff', 'assets', 'rdRatio'] } },
    { name: 'year', in: 'query', schema: { type: 'integer' } },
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
  return adoptedValues(input.page, input.limit, input)
})
