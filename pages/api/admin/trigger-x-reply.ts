import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '../../../lib/adminAuth'
import { runReply } from '../../../lib/xbot/xReplier'
import { logPdcaPayload } from '../../../lib/pdca/pdcaHelpers'

export const maxDuration = 30

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  if (!requireAdmin(req, res)) return

  try {
    const result = await runReply()
    await logPdcaPayload('x_reply', result as unknown as Record<string, unknown>, !('error' in result))
    return res.status(200).json(result)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await logPdcaPayload('x_reply', { error: msg }, false)
    return res.status(200).json({ error: msg })
  }
}
