import { valueInput, indicatorInput, authorizeIndicatorWrite } from '../../utils/indicator-input'
import { recordValue } from '../../utils/indicator-store'

defineRouteMeta({ openAPI: {
  "tags": [
    "经济指标"
  ],
  "summary": "登记年度营收材料",
  "requestBody": {
    "required": true,
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "required": [
            "enterpriseId",
            "metric",
            "year",
            "basis",
            "material",
            "locator",
            "unit"
          ],
          "properties": {
            "enterpriseId": {
              "type": "integer"
            },
            "metric": {
              "type": "string",
              "enum": [
                "revenue"
              ]
            },
            "year": {
              "type": "integer"
            },
            "basis": {
              "type": "string"
            },
            "material": {
              "type": "string"
            },
            "locator": {
              "type": "string"
            },
            "unit": {
              "type": "string",
              "enum": ["元", "万元", "亿元"]
            },
            "originalValue": {
              "type": [
                "string",
                "null"
              ]
            },
            "amount": {
              "type": [
                "string",
                "null"
              ]
            },
            "lower": {
              "type": [
                "string",
                "null"
              ]
            },
            "upper": {
              "type": [
                "string",
                "null"
              ]
            }
          }
        }
      }
    }
  },
  "description": "自动化通过 Bearer token 提交，页面通过同源浏览器校验提交。",
  "responses": {
    "201": {
      "description": "登记年度营收材料"
    }
  }
} })

export default defineEventHandler(async event => {
  authorizeIndicatorWrite(event)
  const input = indicatorInput(valueInput, await readBody(event))
  const record = await recordValue(input)
  setResponseStatus(event, 201)
  return record
})
