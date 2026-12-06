import { evidenceCorrectionRoute } from '#sme-roster/server/utils/roster-evidence-correction-route'
defineRouteMeta({
  "openAPI": {
    "tags": ["正式事实精确读回"],
    "summary": "精确读取正式出处与可选公布原值修订",
    "description": "管理员会话或具备 rest 与 business:read 权限的 API 密钥可读取正式出处。可按需读取脱敏的最新公布原值或修订历史。未留存的原值标为 unknown_legacy。单字段最多 4000 个 UTF-16 码元，投影默认上限 16 KiB，最高 64 KiB。历史按修订号倒序，每页默认 20 条，最多 50 条。",
    "security": [{"bearerAuth": []}, {"apiKeyHeader": []}, {"adminSession": []}, {"localAdminSession": []}],
    "parameters": [
      {"name": "id", "in": "path", "required": true, "schema": {"type": "integer", "minimum": 1, "maximum": 9007199254740991}},
      {
        "name": "official",
        "in": "query",
        "required": false,
        "schema": {"type": "string", "enum": ["latest", "history"]},
        "description": "省略时读出处基本信息。latest 返回最新公布原值，history 返回修订历史。三种读取使用相同权限。"
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "schema": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20},
        "description": "Only history or event latest pagination"
      },
      {"name": "beforeRevision", "in": "query", "required": false, "schema": {"type": "integer", "minimum": 1, "maximum": 9007199254740991}},
      {
        "name": "maxBytes",
        "in": "query",
        "required": false,
        "schema": {"type": "integer", "minimum": 1, "maximum": 65536, "default": 16384},
        "description": "UTF8 bytes of the added official envelope; no truncation"
      }
    ],
    "responses": {
      "200": {
        "description": "原响应保持；显式opt-in时仅新增official字段",
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "properties": {
                "official": {
                  "type": "object",
                  "properties": {
                    "formatVersion": {"type": "integer", "enum": [1]},
                    "source": {"type": "string", "enum": ["official_evidence"]},
                    "responseRedacted": {"type": "boolean", "enum": [true]},
                    "uncaptured": {"type": "string", "enum": ["unknown_legacy"]},
                    "availability": {"enum": ["available", "unknown_legacy", "empty_page", "captured_rows"], "type": "string"},
                    "row": {
                      "type": ["object", "null"],
                      "description": "Captured values, never filled from record/current file. currentOwner is independent of captured origin.",
                      "properties": {
                        "evidenceId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                        "eventId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                        "revision": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                        "capturedRecordId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                        "capturedEnterpriseId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                        "nameRaw": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                        "usccRaw": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                        "districtRaw": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                        "path": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                        "sha256": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                        "attachment": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                        "sectionKey": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                        "sourceDocumentId": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991},
                        "storedFileId": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991},
                        "listNo": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991},
                        "page": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991},
                        "bytes": {"type": ["integer", "null"], "minimum": 0},
                        "sourceBindingKnown": {"type": "boolean"},
                        "actor": {"type": "object", "properties": {"type": {"enum": ["user", "agent"], "type": "string"}, "id": {"type": "string"}}},
                        "basis": {"type": "string"},
                        "command": {"type": "object", "description": "Original typed import/correction reference"},
                        "createdAt": {"type": "string"},
                        "currentOwner": {
                          "type": ["object", "null"],
                          "properties": {
                            "recordId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                            "enterpriseId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991}
                          }
                        }
                      }
                    },
                    "rows": {
                      "type": "array",
                      "maxItems": 50,
                      "items": {
                        "type": "object",
                        "description": "Captured values, never filled from record/current file. currentOwner is independent of captured origin.",
                        "properties": {
                          "evidenceId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                          "eventId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                          "revision": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                          "capturedRecordId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                          "capturedEnterpriseId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                          "nameRaw": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                          "usccRaw": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                          "districtRaw": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                          "path": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                          "sha256": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                          "attachment": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                          "sectionKey": {"type": ["string", "null"], "description": "Maximum 4000 JavaScript UTF-16 code units; values are not trimmed."},
                          "sourceDocumentId": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991},
                          "storedFileId": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991},
                          "listNo": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991},
                          "page": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991},
                          "bytes": {"type": ["integer", "null"], "minimum": 0},
                          "sourceBindingKnown": {"type": "boolean"},
                          "actor": {"type": "object", "properties": {"type": {"enum": ["user", "agent"], "type": "string"}, "id": {"type": "string"}}},
                          "basis": {"type": "string"},
                          "command": {"type": "object", "description": "Original typed import/correction reference"},
                          "createdAt": {"type": "string"},
                          "currentOwner": {
                            "type": ["object", "null"],
                            "properties": {
                              "recordId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
                              "enterpriseId": {"type": "integer", "minimum": 1, "maximum": 9007199254740991}
                            }
                          }
                        }
                      }
                    },
                    "nextBeforeRevision": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991},
                    "nextAfterEvidenceId": {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991}
                  }
                }
              }
            }
          }
        }
      },
      "400": {"description": "严格参数或组合不合法"},
      "401": {"description": "管理员会话或 API 密钥缺失、失效或已撤销"},
      "403": {"description": "当前凭据缺少 REST 访问或 business:read 权限"},
      "404": {"description": "精确出处/正式事件不存在"},
      "413": {"description": "field_limit/response_limit/source_limit；不截原文"}
    }
  }
})

export default evidenceCorrectionRoute('get')
