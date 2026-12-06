import { adoptionInput, indicatorInput, authorizeIndicatorWrite } from '../../utils/indicator-input'
import { adoptValue } from '../../utils/indicator-store'
import { getEventAuthPrincipal, injectTextActor } from '#core/server/utils/auth-principal'

defineRouteMeta({ openAPI: {
  "tags": [
    "经济指标"
  ],
  "summary": "采用指定版本的指标材料",
  "requestBody": {
    "required": true,
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "required": [
            "valueId",
            "predecessorId",
            "actor",
            "reason"
          ],
          "properties": {
            "valueId": {
              "type": "integer"
            },
            "predecessorId": {
              "type": [
                "integer",
                "null"
              ],
              "description": "预期的当前采用记录编号；首次采用传 null。"
            },
            "actor": {
              "type": "string"
            },
            "reason": {
              "type": "string"
            }
          }
        }
      }
    }
  },
  "description": "自动化通过 Bearer token 提交，页面通过同源浏览器校验提交。",
  "responses": {
    "201": {
      "description": "采用指定版本的指标材料"
    },
    "409": {
      "description": "当前采用记录已变化，请重新读取。"
    }
  }
} })

export default defineEventHandler(async event => {
  authorizeIndicatorWrite(event)
  const input = indicatorInput(adoptionInput, injectTextActor(await readBody(event), getEventAuthPrincipal(event)))
  const record = await adoptValue(input)
  setResponseStatus(event, 201)
  return record
})
