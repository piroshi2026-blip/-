import type { NextApiRequest, NextApiResponse } from 'next'
import { runJudge } from '../../../lib/judge/judge'
import { assertCronAuthorized } from '../../../lib/pdca/cronGuard'

export const maxDuration = 300

/** 締切を過ぎた問いを調べて判定する。?limit=1〜5（既定1） */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (!assertCronAuthorized(req, res)) return
  const limit = Math.min(5, Math.max(1, Number(req.query.limit) || 1))
  try {
    return res.status(200).json(await runJudge(limit))
  } catch (e) {
    return res.status(500).json({ error: e instanceof Error ? e.message : String(e) })
  }
}
