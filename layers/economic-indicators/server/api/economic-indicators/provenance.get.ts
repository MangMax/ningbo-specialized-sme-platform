import { scopeQuery, indicatorInput } from '../../utils/indicator-input'
import { provenance } from '../../utils/indicator-store'

defineRouteMeta({ openAPI: {
  "tags": [
    "经济指标"
  ],
  "summary": "查看指标来源及历次采用决定",
  "parameters": [
    {
      "in": "query",
      "name": "enterpriseId",
      "required": true,
      "schema": {
        "type": "integer"
      }
    },
    {
      "in": "query",
      "name": "metric",
      "required": true,
      "schema": {
        "type": "string",
        "enum": [
          "revenue", "mainRevenue", "rdExpense", "rdStaff", "assets", "rdRatio"
        ]
      }
    },
    {
      "in": "query",
      "name": "year",
      "required": true,
      "schema": {
        "type": "integer"
      }
    },
    {
      "in": "query",
      "name": "basis",
      "required": true,
      "schema": {
        "type": "string"
      }
    }
  ],
  "responses": {
    "200": {
      "description": "查看指标来源及历次采用决定"
    }
  }
} })

export default defineEventHandler(event => {
  const input = indicatorInput(scopeQuery, getQuery(event))
  return provenance(input)
})
