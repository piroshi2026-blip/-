import { randomUUID } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '../../../lib/adminAuth'
import { getServiceSupabase } from '../../../lib/pdca/supabaseAdmin'

const IMAGE_BUCKET = 'market-images'
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif']

const MARKET_FIELDS = ['title', 'description', 'category', 'end_date', 'resolution_date', 'image_url', 'source_url', 'auto_resolve']
const CATEGORY_FIELDS = ['name', 'icon', 'display_order']
const PROFILE_FIELDS = ['point_balance', 'is_hidden_from_ranking']
const CONFIG_FIELDS = ['site_title', 'site_description', 'admin_message', 'show_ranking', 'share_text_base']

class BadRequest extends Error {}

/** 許可した列だけを取り出す */
function pick(source: unknown, fields: string[]): Record<string, unknown> {
  const src = (source ?? {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const f of fields) if (src[f] !== undefined) out[f] = src[f]
  if (Object.keys(out).length === 0) throw new BadRequest('更新する項目がありません')
  return out
}

function requireId(value: unknown): string | number {
  if ((typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value !== '')) return value
  throw new BadRequest('id が必要です')
}

function check<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  return result.data
}

type Body = Record<string, any>

/** Supabase は1回に1000件までしか返さないので、続きがなくなるまで読む */
async function allMarkets(): Promise<unknown[]> {
  const size = 1000
  const all: unknown[] = []
  for (let from = 0; ; from += size) {
    const rows = check(await getServiceSupabase().from('markets').select('*, market_options(*)').order('id').range(from, from + size - 1)) as unknown[]
    all.push(...rows)
    if (rows.length < size) return all
  }
}

/** 管理画面が行う DB 操作。ブラウザから直接 DB を書き換えないよう、すべてここを通す。 */
const actions: Record<string, (body: Body) => Promise<unknown>> = {
  async list() {
    const sb = getServiceSupabase()
    const [markets, categories, users, config] = await Promise.all([
      allMarkets(),
      sb.from('categories').select('*').order('display_order', { ascending: true }),
      sb.from('profiles').select('*').order('point_balance', { ascending: false }),
      sb.from('site_config').select('*').maybeSingle(),
    ])
    return { markets, categories: check(categories), users: check(users), config: check(config) }
  },

  async createMarket({ market, options }) {
    const names = Array.isArray(options) ? options.map(o => String(o).trim()).filter(Boolean) : []
    if (!market?.title || !market?.end_date) throw new BadRequest('タイトルと締切が必要です')
    if (names.length < 2) throw new BadRequest('選択肢を2つ以上入力してください')
    check(await getServiceSupabase().rpc('create_market_with_options', {
      title_input: market.title,
      category_input: market.category,
      end_date_input: market.end_date,
      description_input: market.description ?? '',
      image_url_input: market.image_url ?? '',
      options_input: names,
    }))
  },

  async updateMarket({ id, market, options, newOption }) {
    const sb = getServiceSupabase()
    const marketId = requireId(id)
    check(await sb.from('markets').update(pick(market, MARKET_FIELDS)).eq('id', marketId))
    for (const opt of Array.isArray(options) ? options : []) {
      check(await sb.from('market_options').update({ name: String(opt.name) }).eq('id', requireId(opt.id)).eq('market_id', marketId))
    }
    const name = typeof newOption === 'string' ? newOption.trim() : ''
    if (name) check(await sb.from('market_options').insert([{ market_id: marketId, name, pool: 0 }]))
  },

  async deleteMarket({ id }) {
    const sb = getServiceSupabase()
    const marketId = requireId(id)
    check(await sb.from('bets').delete().eq('market_id', marketId))
    check(await sb.from('market_options').delete().eq('market_id', marketId))
    check(await sb.from('markets').delete().eq('id', marketId))
  },

  async resolveMarket({ id, optionId }) {
    check(await getServiceSupabase().rpc('resolve_market', {
      market_id_input: requireId(id),
      winning_option_id: requireId(optionId),
    }))
    // 手動で確定したので、承認待ちのAIの案は取り下げる
    await getServiceSupabase().from('market_judgments').delete().eq('market_id', requireId(id)).eq('status', 'proposed')
  },

  async createCategory({ category }) {
    if (!category?.name) throw new BadRequest('カテゴリ名が必要です')
    check(await getServiceSupabase().from('categories').insert([pick(category, CATEGORY_FIELDS)]))
  },

  async updateCategory({ id, category }) {
    check(await getServiceSupabase().from('categories').update(pick(category, CATEGORY_FIELDS)).eq('id', requireId(id)))
  },

  async deleteCategory({ id }) {
    check(await getServiceSupabase().from('categories').delete().eq('id', requireId(id)))
  },

  async updateProfile({ id, profile }) {
    check(await getServiceSupabase().from('profiles').update(pick(profile, PROFILE_FIELDS)).eq('id', requireId(id)))
  },

  async deleteProfile({ id }) {
    check(await getServiceSupabase().from('profiles').delete().eq('id', requireId(id)))
  },

  async updateConfig({ id, config }) {
    check(await getServiceSupabase().from('site_config').update(pick(config, CONFIG_FIELDS)).eq('id', requireId(id)))
  },

  /** 画像はこの署名付き URL を使ってブラウザから直接アップロードする（Vercel の本文サイズ上限を避けるため） */
  async createImageUpload({ extension }) {
    const ext = String(extension ?? '').toLowerCase()
    if (!IMAGE_EXTENSIONS.includes(ext)) throw new BadRequest(`対応している画像形式: ${IMAGE_EXTENSIONS.join(', ')}`)
    const bucket = getServiceSupabase().storage.from(IMAGE_BUCKET)
    const path = `${randomUUID()}.${ext}`
    const { data, error } = await bucket.createSignedUploadUrl(path)
    if (error) throw new Error(error.message)
    return { path, token: data.token, publicUrl: bucket.getPublicUrl(path).data.publicUrl }
  },
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (!requireAdmin(req, res)) return

  const name = String(req.body?.action ?? '')
  if (!Object.prototype.hasOwnProperty.call(actions, name)) {
    return res.status(400).json({ error: '不明な操作です' })
  }
  try {
    const result = await actions[name](req.body)
    return res.status(200).json(result ?? { ok: true })
  } catch (e) {
    const status = e instanceof BadRequest ? 400 : 500
    return res.status(status).json({ error: e instanceof Error ? e.message : String(e) })
  }
}
