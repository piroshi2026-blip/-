import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '../../../lib/adminAuth'
import { getServiceSupabase } from '../../../lib/pdca/supabaseAdmin'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (!requireAdmin(req, res)) return

  const sb = getServiceSupabase()
  const { data, error } = await sb
    .from('pdca_runs')
    .select('id, ok, payload, created_at')
    .order('created_at', { ascending: false })
    .limit(30)

  if (error) return res.status(200).json({ runs: null, tableError: error.message })
  return res.status(200).json({ runs: data ?? [] })
}
