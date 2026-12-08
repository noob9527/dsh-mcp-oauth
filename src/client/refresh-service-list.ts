import { z } from 'zod'
import { statusSchema, type ServerStatus } from '../config.ts'

const listSchema = z.array(statusSchema)

/** Keep the last valid list visible until a later poll succeeds. */
export async function refreshServiceList(read: () => Promise<unknown>, signal: AbortSignal,
  setRows: (rows: ServerStatus[]) => void, setFailed: (failed: boolean) => void): Promise<void> {
  let rows: ServerStatus[]
  try { rows = listSchema.parse(await read()) }
  catch {
    if (!signal.aborted) setFailed(true)
    return
  }
  if (signal.aborted) return
  setRows(rows)
  setFailed(false)
}
