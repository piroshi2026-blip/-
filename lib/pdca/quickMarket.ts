import { MLB_TOPIC_RE } from './fetchTrends'
import { draftMarketFromTrend, type DraftMarket } from './draftMarket'
import { fetchMarketImage } from './fetchImage'
import {
  insertMarket,
  isTooSimilar,
  logPdcaPayload,
  resolveNewMarketId,
} from './pdcaHelpers'
import { getServiceSupabase } from './supabaseAdmin'
import { formatWorldContextForPrompt } from './fetchContext'
import { preloadDraftData, type PreloadedDraftData } from './generateDraft'

/** 正解のない意見の問いを選ぶ割合。結果発表がある問いを中心にする。 */
const THEME_RATIO = 0.15

/** AIが示した結果判明日を使う。締切から1年以内の日付でなければ、タイトルと締切から決める。 */
function pickResolutionDate(draft: DraftMarket, endDate: Date): Date {
  const stated = new Date(`${draft.result_date}T14:00:00.000Z`)
  const wait = stated.getTime() - endDate.getTime()
  if (wait >= 0 && wait <= 366 * 86_400_000) return stated
  return resolveResolutionDate(draft.title, endDate)
}

/**
 * タイトルに「YYYY年」が含まれ、かつその年が現在〜1年後の範囲なら
 * 翌年1月30日を判定日とする（例：「2026年までに…」→ 2027-01-30）。
 * それ以外は締切日 + 21日。
 */
function resolveResolutionDate(title: string, endDate: Date): Date {
  const now = new Date()
  const currentYear = now.getFullYear()
  const m = title.match(/(20\d{2})年/)
  if (m) {
    const year = parseInt(m[1])
    if (year >= currentYear && year <= currentYear + 1) {
      return new Date(`${year + 1}-01-30T00:00:00.000Z`)
    }
  }
  const res = new Date(endDate)
  res.setDate(res.getDate() + 21)
  return res
}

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

  // ランダムにアイテムを選ぶ（重複なら別のアイテムで1回リトライ）
  const themes = pool.filter(i => i.isTheme)
  const news = pool.filter(i => !i.isTheme)
  const pickItem = () => {
    const from = news.length === 0 || (themes.length > 0 && Math.random() < THEME_RATIO) ? themes : news
    return from[Math.floor(Math.random() * from.length)]
  }
  let item = pickItem()
  if (isTooSimilar(item.title, recentTitles)) {
    const alt = pickItem()
    if (!isTooSimilar(alt.title, recentTitles)) item = alt
  }

  const isMlb = !item.isTheme && MLB_TOPIC_RE.test(item.title)
  const kind: 'mlb' | 'general' = isMlb ? 'mlb' : 'general'

  let draft = await draftMarketFromTrend(
    item,
    kind === 'mlb' ? sportsDefault : defaultCategory,
    allowedCategories,
    { flavor: kind, worldContext, recentTitles }
  )
  // 生成後も重複チェック（タイトルレベル）
  if (isTooSimilar(draft.title, recentTitles)) {
    const altItem = pickItem()
    const altDraft = await draftMarketFromTrend(
      altItem,
      !altItem.isTheme && MLB_TOPIC_RE.test(altItem.title) ? sportsDefault : defaultCategory,
      allowedCategories,
      { flavor: kind, worldContext, recentTitles }
    ).catch(() => draft)
    if (!isTooSimilar(altDraft.title, recentTitles)) draft = altDraft
  }

  const catOk = allowedCategories.includes(draft.category)
    ? draft.category
    : kind === 'mlb'
      ? sportsDefault
      : defaultCategory
  draft = { ...draft, category: catOk }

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
    const resolutionDate = pickResolutionDate(draft, endDate)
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
    { headline: item.title, title: draft.title, kind, marketId, insertOk },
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
