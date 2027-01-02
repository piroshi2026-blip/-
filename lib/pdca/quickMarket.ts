import { MLB_TOPIC_RE } from './fetchTrends'
import { draftMarketFromTrend } from './draftMarket'
import { fetchMarketImage } from './fetchImage'
import {
  insertMarket,
  isTooSimilar,
  logPdcaPayload,
  resolveNewMarketId,
} from './pdcaHelpers'
import { findProblem } from './reviewDraft'
import { getServiceSupabase } from './supabaseAdmin'
import { formatWorldContextForPrompt } from './fetchContext'
import { preloadDraftData, type PreloadedDraftData } from './generateDraft'

/** 正解のない意見の問いを選ぶ割合。結果発表がある問いを中心にする。 */
const THEME_RATIO = 0.15

/** 点検に落ちたとき、別の題材で作り直す回数の上限（最初の1回を含む） */
const MAX_DRAFTS = 3

export type QuickMarketResult = {
  headline: string
  title: string
  category: string
  marketId: number | null
  tweetId: string | null
  tweetError: string | null
}

/**
 * RSS から1件ランダムに選び、問いを生成 → Supabase 公開 → X 投稿までまとめて実行。
 * preloaded を渡すと RSS/worldCtx 取得をスキップできる（pdca-hourly で2並列時に効果的）。
 */
export async function createQuickMarket(preloaded?: PreloadedDraftData, skipImage = false): Promise<QuickMarketResult> {
  const loaded = preloaded ?? (await preloadDraftData())
  const { pool, worldCtx, allowedCategories, defaultCategory, sportsDefault, recentTitles } = loaded
  const worldContext = formatWorldContextForPrompt(worldCtx)

  const themes = pool.filter(i => i.isTheme)
  const news = pool.filter(i => !i.isTheme)
  const pickItem = () => {
    const from = news.length === 0 || (themes.length > 0 && Math.random() < THEME_RATIO) ? themes : news
    return from[Math.floor(Math.random() * from.length)]
  }

  const rejected: string[] = []
  const draftOnce = async () => {
    const item = pickItem()
    const kind: 'mlb' | 'general' = !item.isTheme && MLB_TOPIC_RE.test(item.title) ? 'mlb' : 'general'
    const fallbackCategory = kind === 'mlb' ? sportsDefault : defaultCategory
    const draft = await draftMarketFromTrend(item, fallbackCategory, allowedCategories, { flavor: kind, worldContext, recentTitles })
    if (!allowedCategories.includes(draft.category)) draft.category = fallbackCategory
    // 意見の問いは正解がないので、答えが出るかどうかの点検はしない
    const problem = isTooSimilar(draft.title, recentTitles) ? '最近の問いと似ている'
      : item.isTheme ? null : await findProblem(draft, item)
    if (problem) rejected.push(`${draft.title}（${problem}）`)
    return problem ? null : { item, kind, draft }
  }

  let passed: Awaited<ReturnType<typeof draftOnce>> = null
  for (let i = 0; i < MAX_DRAFTS && !passed; i++) passed = await draftOnce()
  if (!passed) throw new Error(`点検に通る問いができなかったため、公開しませんでした: ${rejected.join(' / ')}`)
  const { item, kind, draft } = passed

  const imageUrl = skipImage ? null : await fetchMarketImage(draft, kind, item.link).catch(() => null)

  const ins = await insertMarket(draft, imageUrl)
  if (ins.error) throw new Error(ins.error)

  const sb = getServiceSupabase()

  // タイトルで検索して実際に挿入されたか確認
  const { data: byTitle } = await sb
    .from('markets')
    .select('id')
    .eq('title', draft.title)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const insertOk = byTitle?.id != null
  const marketId = insertOk
    ? Number(byTitle!.id)
    : await resolveNewMarketId(sb, draft.title)

  // source_url / source_title / resolution_date / auto_resolve を保存
  if (insertOk && marketId) {
    const endDate = new Date()
    endDate.setDate(endDate.getDate() + draft.endDays)
    const resolutionDate = item.isTheme ? endDate : new Date(`${draft.result_date}T14:00:00.000Z`)
    const updateData: Record<string, unknown> = {
      source_url: item.link ?? null,
      source_title: item.title ?? null,
      resolution_date: resolutionDate.toISOString(),
    }
    if (draft.auto_resolve) updateData.auto_resolve = true
    try {
      await sb.from('markets').update(updateData).eq('id', marketId)
    } catch { /* ignore */ }
  }

  await logPdcaPayload(
    'pdca_quick',
    { headline: item.title, title: draft.title, kind, marketId, insertOk, rejected },
    insertOk
  )

  return {
    headline: item.title,
    title: draft.title,
    category: draft.category,
    marketId,
    tweetId: null,
    tweetError: null,
  }
}
