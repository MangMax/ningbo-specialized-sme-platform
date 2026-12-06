import { importReceiptRoute } from '../../../../utils/import-receipts-route'

defineRouteMeta({
  "openAPI": {
    "tags": [
      "导入回执"
    ],
    "summary": "精确读取导入批次回执（只读）",
    "description": "batchId、idempotencyKey 或历史 receiptId 三选一。只读、不提交、不消费 key；不返回请求原文或全部逐项结果。preflight=仅预检；processing=提交尚无终态（不推断成功）；failed=失败；committed=已提交。需要管理员会话或具备业务读取权限的 REST API 密钥。",
    "security": [
      {
        "bearerAuth": []
      }
    ],
    "parameters": [
      {
        "name": "batchId",
        "in": "query",
        "schema": {
          "type": "integer",
          "minimum": 1
        }
      },
      {
        "name": "idempotencyKey",
        "in": "query",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "receiptId",
        "in": "query",
        "schema": {
          "type": "integer",
          "minimum": 1
        }
      }
    ],
    "responses": {
      "200": {
        "description": "只读回执结果；Cache-Control: no-store",
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "properties": {
                "batchId": {
                  "type": "integer",
                  "minimum": 1
                },
                "receiptId": {
                  "type": "integer",
                  "nullable": true
                },
                "idempotencyKey": {
                  "type": "string"
                },
                "idempotencyKeyTruncated": { "type": "boolean", "description": "幂等键显示是否超过4096字符；超长旧键请固定batchId" },
                "sourceIdentityTruncated": { "type": "boolean", "description": "来源身份显示是否超过4096字符" },
                "sourceKind": {
                  "type": "string",
                  "enum": [
                    "announcement",
                    "platform_export",
                    "alias_evidence"
                  ]
                },
                "sourceIdentity": {
                  "type": "string"
                },
                "status": {
                  "type": "string",
                  "enum": [
                    "preflight",
                    "processing",
                    "failed",
                    "committed"
                  ]
                },
                "operation": {
                  "type": "string",
                  "nullable": true,
                  "enum": [
                    "preflight",
                    "commit",
                    "replay"
                  ]
                },
                "createdAt": {
                  "type": "string"
                },
                "completedAt": {
                  "type": "string",
                  "nullable": true
                },
                "committedAt": {
                  "type": "string",
                  "nullable": true
                },
                "itemCount": {
                  "type": "integer"
                },
                "summary": {
                  "type": "object",
                  "nullable": true,
                  "properties": {
                    "written": {
                      "type": "integer"
                    },
                    "skipped": {
                      "type": "integer"
                    },
                    "failed": {
                      "type": "integer"
                    },
                    "evidenceRepointed": {
                      "type": "integer"
                    }
                  }
                }
              }
            }
          }
        }
      },
      "400": {
        "description": "invalid_query：选择器不合法"
      },
      "401": {
        "description": "管理员会话或 API 密钥无效"
      },
      "403": {
        "description": "API 密钥缺少 REST 或业务读取权限"
      },
      "404": {
        "description": "not_found 或 not_retained；不创建目标"
      }
    }
  }
})

export default importReceiptRoute('get')
