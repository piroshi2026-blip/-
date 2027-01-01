import { createHash, createHmac, timingSafeEqual } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'

const COOKIE_NAME = 'yosoru_admin_session'
const SESSION_SECONDS = 60 * 60 * 24 * 7
const MIN_PASSWORD_LENGTH = 16

/** 過去に公開リポジトリへ載ったため、二度と使えないパスワード */
const LEAKED_PASSWORDS = ['yosoru_admin']

/** ADMIN_PASSWORD が未設定・短すぎる・漏洩済みなら null（＝管理機能は全て閉じる） */
function getAdminPassword(): string | null {
  const pw = process.env.ADMIN_PASSWORD?.trim()
  if (!pw || pw.length < MIN_PASSWORD_LENGTH || LEAKED_PASSWORDS.includes(pw)) return null
  return pw
}

function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

/** 鍵はパスワード由来なので、ADMIN_PASSWORD を変えると既存セッションは全て無効になる */
function sign(expires: string, password: string): string {
  return createHmac('sha256', password).update(`admin-session:${expires}`).digest('hex')
}

function cookie(value: string, maxAge: number): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${COOKIE_NAME}=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
}

export function isAdminConfigured(): boolean {
  return getAdminPassword() !== null
}

export function verifyAdminPassword(input: unknown): boolean {
  const pw = getAdminPassword()
  return pw !== null && typeof input === 'string' && safeEqual(input, pw)
}

export function startAdminSession(res: NextApiResponse): void {
  const pw = getAdminPassword()
  if (!pw) throw new Error('ADMIN_PASSWORD が未設定です')
  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS)
  res.setHeader('Set-Cookie', cookie(`${expires}.${sign(expires, pw)}`, SESSION_SECONDS))
}

export function endAdminSession(res: NextApiResponse): void {
  res.setHeader('Set-Cookie', cookie('', 0))
}

export function hasAdminSession(req: NextApiRequest): boolean {
  const pw = getAdminPassword()
  const [expires, signature, ...rest] = (req.cookies[COOKIE_NAME] ?? '').split('.')
  if (!pw || !expires || !signature || rest.length > 0) return false
  if (!safeEqual(signature, sign(expires, pw))) return false
  return Number(expires) > Date.now() / 1000
}

/** 管理 API の先頭で呼ぶ。false のときは応答済みなので、そのまま return する。 */
export function requireAdmin(req: NextApiRequest, res: NextApiResponse): boolean {
  res.setHeader('Cache-Control', 'no-store')
  if (hasAdminSession(req)) return true
  res.status(401).json({ error: 'ログインが必要です。管理画面に再ログインしてください' })
  return false
}
