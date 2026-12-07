import { getQuery, setHeader, setResponseStatus } from 'h3'
import { readRuntimeImportReceipt } from './import-receipts-runtime'
import { ImportReceiptError, type ImportReceiptAction } from './import-receipt-model'

export function importReceiptRoute(action: ImportReceiptAction) {
  return defineEventHandler(async event => {
    setHeader(event, 'cache-control', 'no-store')
    try { return await readRuntimeImportReceipt(action, getQuery(event)) }
    catch (error) {
      if (!(error instanceof ImportReceiptError)) {
        if(getQuery(event).projection!==undefined) {setResponseStatus(event,500);return {error:{code:'internal_error',message:'Exact snapshot read failed'}}}
        throw error
      }
      setResponseStatus(event, error.statusCode)
      return { error: { code: error.code, message: error.message, ...(error.requiredBytes===undefined?{}:{requiredBytes:error.requiredBytes}) } }
    }
  })
}
