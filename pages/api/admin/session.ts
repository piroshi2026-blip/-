import type { NextApiRequest, NextApiResponse } from 'next'
import {
  endAdminSession,
  hasAdminSession,
  isAdminConfigured,
  startAdminSession,
  verifyAdminPassword,
} from '../../../lib/adminAuth'

/** GET: ログイン状態の確認 / POST: ログイン / DELETE: ログアウト */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')

  if (req.method === 'GET') {
    return res.status(200).json({ authenticated: hasAdminSession(req) })
  }

  if (req.method === 'DELETE') {
    endAdminSession(res)
    return res.status(200).json({ ok: true })
  }

  if (req.method === 'POST') {
    if (!isAdminConfigured()) {
      return res.status(503).json({
        error: 'サーバーの環境変数 ADMIN_PASSWORD に、16文字以上の新しいパスワードを設定してください',
      })
    }
    if (!verifyAdminPassword(req.body?.password)) {
      // 総当たりを遅くする
      await new Promise(resolve => setTimeout(resolve, 1000))
      return res.status(401).json({ error: 'パスワードが違います' })
    }
    startAdminSession(res)
    return res.status(200).json({ ok: true })
  }

  res.setHeader('Allow', 'GET, POST, DELETE')
  return res.status(405).json({ error: 'Method not allowed' })
}
