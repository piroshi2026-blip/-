import type { TrendItem } from './fetchTrends'
import Anthropic from '@anthropic-ai/sdk'
import { jstDateString } from './jstDate'

export type DraftMarket = {
  title: string
  description: string
  category: string
  options: string[]
  endDays: number
  auto_resolve?: boolean
  /** 結果がわかる見込みの日（YYYY-MM-DD） */
  result_date?: string
}

/** 問いの判定基準（将来の予想の正誤をどう決めるか）。UI・自動生成の既定文。 */
export const DEFAULT_RESOLUTION_DESCRIPTION =
  '正誤は公式の公表・実績・主要報道を根拠に、運営判断で確定します。'

const BLACKBURN_AWARDS_RE = /ブラックバーン.*年間表彰|森下龍矢|大橋祐紀/
const BLACKBURN_TITLE = 'ブラックバーンの年間表彰は日本人コンビが独占するか？（森下龍矢や大橋祐紀）'
const BLACKBURN_DESCRIPTION =
  '判定は公表・実績・主要報道を基準にします（運営の判断で確定）。'
const BLACKBURN_OPTIONS = [
  '日本人コンビが独占する',
  '日本人コンビは失速する',
  '1人だけ年間表彰対象に',
]

function isBlackburnAwardsTopic(headline: string): boolean {
  return BLACKBURN_AWARDS_RE.test(headline)
}

function normalizeForCompare(s: string): string {
  return s.replace(/\s+/g, '').trim()
}

/** 見出しの転載に近い問いなら true（チェック工程①） */
export function isLikelyHeadlineEcho(title: string, headline: string): boolean {
  const t = normalizeForCompare(title)
  const h = normalizeForCompare(headline)
  if (!t || !h) return false
  if (t === h) return true
  if (h.includes(t) && t.length >= Math.min(28, h.length * 0.82)) return true
  if (t.includes(h) && h.length >= 28) return true
  const prefix = 22
  if (t.length >= 20 && h.slice(0, prefix) === t.slice(0, prefix)) return true
  return false
}

/** OpenAI なし／エラー時も「見出しそのもの」にはしない（チェック工程②のテンプレ） */
function predictionFallbackTitle(headline: string): string {
  const oneLine = headline.replace(/\s+/g, ' ').trim()
  const hint = oneLine.length > 30 ? `${oneLine.slice(0, 27)}…` : oneLine
  return `${hint}、この先どうなる？`
}

function fallbackDraft(
  headline: string,
  defaultCategory: string,
  opts?: { flavor?: 'general' | 'mlb' }
): DraftMarket {
  if (isBlackburnAwardsTopic(headline)) {
    return {
      title: BLACKBURN_TITLE,
      description: BLACKBURN_DESCRIPTION,
      category: defaultCategory,
      options: BLACKBURN_OPTIONS,
      endDays: Number(process.env.PDCA_DEFAULT_END_DAYS || '7') || 7,
    }
  }
  const mlb = opts?.flavor === 'mlb'
  return {
    title: predictionFallbackTitle(headline),
    description: mlb
      ? `メジャー／日本人選手などスポーツに関する将来の予想です。${DEFAULT_RESOLUTION_DESCRIPTION}`
      : `ニュースを題材にした将来の予想です。${DEFAULT_RESOLUTION_DESCRIPTION}`,
    category: defaultCategory,
    options: mlb
      ? ['達成・上回る', '届かず・下回る', '番狂わせ（怪我・規定変更など）']
      : ['そうなる', 'そうならない', '別の形で決着'],
    endDays: Number(process.env.PDCA_DEFAULT_END_DAYS || '7') || 7,
  }
}

const buildBasePrompt = () => `あなたは予測市場アプリ「ヨソる」の名物企画編集長です。
Polymarket・Kalshiのような「読んだ瞬間に予想したくなる」問いを作ります。
目標はフォロワー獲得・新規ユーザー増加・X拡散。マーケティング視点を最優先にしてください。
JSONのみ返してください。

━━━【バズらせる問いの3条件】━━━
① Xで議論が二極化する：賛否がくっきり分かれ、リプで言い争いが起きる
② シェアしたくなる：「これ友達に聞いてみたい」「タイムラインに流したい」と思わせる
③ 今この瞬間のトレンドと直結：Xトレンド・速報ニュース・直近の炎上と絡める

━━━【新規ユーザーを引き込む問いの特徴】━━━
・誰でも知っている人物・球団・ブランド名が入っている（大谷・ONE PIECE・任天堂等）
・「答えが近い未来に出る」：1週間〜1か月以内に結果がわかる
・「自分ごと」として感じられる：物価・給料・推しアーティスト・スポーツ成績

━━━【タイトルの絶対ルール】━━━
・「【予想】」「【問い】」「【注目】」などの角括弧プレフィックスは絶対に付けない
・ニュース見出しを「○○」と引用形式でタイトルに入れない
・「〜と報じられていますが」「〜という話題について」のような間接表現は使わない
・タイトルは30〜50文字が理想（長くても60文字まで）

━━━【絶対NG：見出しを言い換えただけの問い】━━━
見出し「大谷翔平が2本塁打でドジャース勝利」
❌「大谷翔平のホームランは今後も続くか？」← NG（見出しのコピー）
✅「大谷翔平、今シーズン65本塁打を超えるか？」← OK（具体的数字・挑戦的）

見出し「石破首相が経済対策を発表」
❌「石破首相の経済対策は効果があるか？」← NG（曖昧）
✅「石破政権、${new Date().getFullYear()}年内に内閣不信任案が可決されるか？」← OK（具体・драマチック）

━━━【Polymarket風・バズる理想タイトル例】━━━
「大谷翔平、今季65本塁打の新記録を更新するか？」
「ビットコイン、${new Date().getFullYear()}年末に2000万円を突破するか？」
「日本代表、次のW杯でベスト8進出なるか？」
「次の衆院選、自民党が単独過半数を失うか？」
「日銀、${new Date().getFullYear()}年内にマイナス金利に逆戻りするか？」
「藤井聡太、今年度全8タイトル防衛できるか？」
「円相場、${new Date().getFullYear()}年内に1ドル120円を下回るか？」

━━━【良い問いの5条件】━━━
① 具体的な数字・日付・人名・組織名が入っている（「ある程度」は絶対NG）
② 「自分はどっち派」と読んで0.5秒で意見が出る
③ 結論が明確に出る日が決まっている
④ 30〜50文字で完結（長い文章はNG）
⑤ Xで「これどう思う？」とリプ・RTしたくなる炎上ポテンシャルがある

━━━【大きなトレンド・ストーリーがある問いを最優先】━━━
・「今日の出来事」より「歴史を変えるかもしれない問い」を作る
・AIエージェント・宇宙開発・核融合・再生可能エネルギー・医療革命・先端芸術など、パラダイムシフトのテーマを積極的に活用
・endDays はトレンド系・科学系なら14〜30日、速報系なら3〜7日で使い分ける

[AIエージェント・テクノロジー]
✅「AIエージェントが${new Date().getFullYear()}年末までに人間のソフトエンジニアを完全代替するか？」
✅「Claude・GPT・Gemini、${new Date().getFullYear()}年内に国内シェア首位が入れ替わるか？」
✅「生成AI、${new Date().getFullYear()}年内に日本の国家資格試験で合格点を取るか？」

[宇宙・科学・核融合]
✅「ITER、2030年までに核融合の科学的実証に成功するか？」
✅「JAXA月探査、2027年末までに日本人初の月面着陸を達成できるか？」
✅「SpaceX Starship、${new Date().getFullYear()}年内に有人火星周回飛行を実施するか？」

[芸術・文化・エンタメ]
✅「AI作曲・AI絵画、${new Date().getFullYear()}年内に日本の主要音楽賞・美術賞を受賞するか？」
✅「任天堂Switch 2、年内出荷台数1000万台を突破するか？」

━━━【ジャンル別・バズる問いの例（従来型）】━━━
[スポーツ・MLB]
✅「大谷翔平、今シーズン通算300号本塁打を達成できるか？」
✅「村上宗隆は今季三冠王（打率・本塁打・打点）を獲れるか？」
✅「日本代表は次のW杯でベスト8以上に進めるか？」

[政治・社会]
✅「次の参院選、自民・公明の与党が過半数割れするか？」
✅「${new Date().getFullYear()}年内に日本の首相が交代するか？」

[経済・ビジネス]
✅「日経平均、${new Date().getFullYear()}年内に5万円を超えるか？」
✅「円相場、年内に1ドル120円を下回る円高が来るか？」

━━━【optionsの作り方】━━━
感情が真っ二つに分かれる3択。楽観派・悲観派・番狂わせの3択：
例）「達成・超える」「届かず」「怪我・制度変更で無効」
例）「成功」「失敗・中断」「予想外の展開」
各選択肢は15文字以内・体言止めで歯切れよく。

━━━【出力キー】━━━
title（60文字以内・プレフィックスなし・読んだ瞬間に予想したくなる・Xでバズるポテンシャルあり）
description（判定基準1〜2文・必ず「正誤は公式の公表・実績・主要報道を根拠に、運営判断で確定」趣旨を含む）
category（利用可能な一覧から完全一致で選ぶ）
options（ちょうど3つ・各15文字以内・体言止め）
endDays（3〜30の整数。トレンド・科学・宇宙・AI系は14〜30、速報系は3〜7）`

/**
 * タイトル・descriptionに記載された年が判定日（endDays+21日後）より先なら
 * 判定基準日と整合しないためアンケート型（auto_resolve=true）にする。
 * 例: endDays=14 なのに description に「2030年のデータで判定」→ true
 */
export function shouldBeAutoResolve(draft: Pick<DraftMarket, 'title' | 'description' | 'endDays'>): boolean {
  const now = new Date()
  const resolutionDate = new Date(now)
  // quickMarket は endDate+21日を resolution_date にするのでその分を考慮
  resolutionDate.setDate(resolutionDate.getDate() + draft.endDays + 21)

  const text = `${draft.title} ${draft.description}`
  const years = (text.match(/20[2-9]\d/g) ?? []).map(Number)
  for (const year of years) {
    // 対象年の1月1日が判定日より後なら整合しない
    if (new Date(year, 0, 1) > resolutionDate) return true
  }
  return false
}

function ensureResolutionDescription(desc: string): string {
  const d = desc.trim().slice(0, 500)
  if (!d) return DEFAULT_RESOLUTION_DESCRIPTION
  if (/公表|実績|報道|運営/.test(d)) return d
  return `${d} ${DEFAULT_RESOLUTION_DESCRIPTION}`.trim().slice(0, 500)
}

function extractJsonFromText(text: string): string {
  const block = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/)
  if (block) return block[1].trim()
  const obj = text.match(/\{[\s\S]*\}/)
  if (obj) return obj[0]
  return text.trim()
}

const buildNewsPrompt = () => `あなたは予測市場「ヨソる」の編集長です。ニュース見出しをもとに「読んだ瞬間に予想したくなる問い」を作ります。
JSONオブジェクト1つのみ返す。配列・コードブロック・説明文は不要。

【最優先】見出しが示す「時代の変化・歴史的トレンド」を問いに昇華させること。
AIエージェント・宇宙・核融合・クリーンエネルギー・医療革命・先端芸術など大局的テーマは積極的に活用してよい。ただし結果が近いうちに出る節目（発表・打ち上げ・投票など）を問いにすること。

【事実確認 - 厳守】今日は${jstDateString()}。
・選挙・大会・発売などの日程は、見出しや文脈情報から確かめられるものだけを使う。存在しない予定をtitleに使うことは絶対禁止。
・すでに結果が出ていること、終わった年や大会を問いにしない。

【結果が早く出ること】1〜2週間以内に結果がわかり、公式発表や報道で誰でも確かめられる題材を優先する。誰もが名前を知っている人物・作品・大会・数字を選ぶ。

必須キー（すべて含めること）:
title: 問いのタイトル。見出しそのままは禁止。具体的な数字・人名・期日を入れた「〜するか？」形式・60文字以内
description: 判定基準1〜2文。「公式の公表・実績・主要報道を根拠に、運営判断で確定します。」趣旨を含む
category: 利用可能なカテゴリ一覧から完全一致で1つ選ぶ
options: ちょうど3つの選択肢（各15文字以内・体言止め）
endDays: 3〜14の整数。結果が出る前に締め切ること
result_date: 結果がわかる見込みの日（YYYY-MM-DD）。正解のない問いなら空文字
auto_resolve: 【重要】以下のいずれかに該当する場合は true、それ以外は false
  - descriptionが「〜年のデータで判定」「〜年時点で」など、endDaysの期間内に入手できない将来データを根拠にしている
  - 嗜好・価値観・考え方を問う問い（「〜すべきか」「〜は正しいか」「好みはどちら」など）
  - 正誤が客観的事実で決まらない問い

出力例（近い未来に結果が出る問い → auto_resolve: false）:
{"title":"日経平均、来週末の終値は今週末を上回るか？","description":"東京証券取引所の終値で判定。公式の公表値を根拠に、運営判断で確定します。","category":"経済・投資","options":["上回る","下回る","取引停止など"],"endDays":5,"result_date":"${jstDateString(new Date(Date.now() + 8 * 86_400_000))}","auto_resolve":false}

出力例（2028年以降のデータが必要 → auto_resolve: true）:
{"title":"核融合発電、2030年までに商用化されるか？","description":"2030年時点の商用炉稼働データで判定します。","category":"テクノロジー","options":["商用化成功","研究段階止まり","別方式で実現"],"endDays":14,"result_date":"","auto_resolve":true}`

async function callClaudeForDraft(userContent: string, systemPrompt?: string): Promise<Partial<DraftMarket>> {
  const key = process.env.ANTHROPIC_API_KEY?.trim()
  if (!key) throw new Error('ANTHROPIC_API_KEY未設定')

  const client = new Anthropic({ apiKey: key })
  const model = process.env.CLAUDE_DRAFT_MODEL ?? 'claude-haiku-4-5-20251001'
  const msg = await client.messages.create({
    model,
    max_tokens: 1024,
    system: systemPrompt ?? buildNewsPrompt(),
    messages: [{ role: 'user', content: userContent }],
  })
  const textBlock = msg.content.find((b) => b.type === 'text')
  const text = textBlock && 'text' in textBlock ? (textBlock.text as string) : ''
  if (!text) throw new Error('Claudeレスポンスにtextなし')

  let parsed: Partial<DraftMarket>
  try {
    const raw = JSON.parse(extractJsonFromText(text)) as unknown
    parsed = (Array.isArray(raw) ? raw[0] : raw) as Partial<DraftMarket>
  } catch {
    throw new Error(`JSONパース失敗: ${text.slice(0, 120)}`)
  }
  if (!parsed.title || !Array.isArray(parsed.options) || parsed.options.length < 3) {
    throw new Error(`JSON不正(title/options): ${text.slice(0, 120)}`)
  }
  return parsed
}

async function rewriteEchoingTitle(
  item: TrendItem,
  badTitle: string,
  catList: string,
  flavorNote: string
): Promise<string | null> {
  const rewritePrompt = `ニュース見出し（題材のみ・言葉を使い回さないこと）: ${item.title}\n${flavorNote}\nNG例（コピー気味で却下）: ${badTitle}\n\n見出しの言葉を使わず、「大谷翔平、今季65本塁打の新記録を更新するか？」のような具体的な数字・期間・人名を使い、読んだ人が予想したくなるtitleだけをJSONで返してください。\nキー: title（60文字以内・「【予想】」などプレフィックス禁止）`

  // Claude で書き直し試行
  const claudeKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (claudeKey) {
    try {
      const client = new Anthropic({ apiKey: claudeKey })
      const msg = await client.messages.create({
        model: process.env.CLAUDE_DRAFT_MODEL ?? 'claude-haiku-4-5-20251001',
        max_tokens: 120,
        system: 'あなたは予測市場の編集長です。見出しそのままの問いを「感情に訴える未来の予想」に書き直します。JSONオブジェクトのみ返す。',
        messages: [{ role: 'user', content: rewritePrompt }],
      })
      const textBlock = msg.content.find((b) => b.type === 'text')
      const text = textBlock && 'text' in textBlock ? (textBlock as { text: string }).text : ''
      if (text) {
        const parsed = JSON.parse(extractJsonFromText(text)) as { title?: string }
        const t = String(parsed.title || '').trim().slice(0, 100)
        if (t) return t
      }
    } catch { /* OpenAI にフォールバック */ }
  }

  // OpenAI フォールバック
  const openaiKey = process.env.OPENAI_API_KEY?.trim()
  if (!openaiKey) return null
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0.35,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'あなたは予測市場の編集長です。JSONのみ返す。キー: title（60文字以内・プレフィックス禁止）' },
          { role: 'user', content: rewritePrompt },
        ],
      }),
    })
    if (!res.ok) return null
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
    const raw = data.choices?.[0]?.message?.content
    if (!raw) return null
    const parsed = JSON.parse(raw) as { title?: string }
    const t = String(parsed.title || '').trim().slice(0, 100)
    return t || null
  } catch {
    return null
  }
}

const CLAUDE_THEME_SYSTEM = `あなたは予測市場「ヨソる」の編集長です。社会・哲学・科学テーマを「読んだ瞬間に意見が出る問い」に変換します。
JSONオブジェクト1つのみ返す。配列・コードブロック・説明文は不要。

【最優先】争点がくっきり分かれ、Xで二極化するような問いにする。
「どちらが正しいか」「どうすべきか」など価値観・世界観の対立が浮き彫りになる選択肢を作ること。
テーマに示唆された選択肢を参考にしつつ、より鋭く磨くこと。

必須キー:
title: 問いのタイトル。60文字以内・「〜すべきか？」「〜はどうなるか？」「〜は正当化されるか？」形式
description: 「正解のない問いです。締切後に票の内訳と論点を公表し、ポイントは返却します。」とそのまま書く
category: 利用可能なカテゴリ一覧から完全一致で1つ選ぶ
options: 3つの選択肢（各15文字以内・体言止め）。賛成/反対/条件付き、または三択の価値観対立を表現
endDays: 7〜14の整数
auto_resolve: 哲学・価値観・嗜好・社会テーマは常に true（客観的な正誤が1年以内に出ないため）

出力例:
{"title":"AIとロボットが労働を代替すると社会は豊かになるか？","description":"正解のない問いです。締切後に票の内訳と論点を公表し、ポイントは返却します。","category":"テクノロジー","options":["豊かになる","格差が拡大する","人間の役割が変わる"],"endDays":14,"auto_resolve":true}`

export async function draftMarketFromTrend(
  item: TrendItem,
  defaultCategory: string,
  allowedCategories: string[],
  opts?: { flavor?: 'general' | 'mlb'; worldContext?: string; hint?: string; recentTitles?: string[] }
): Promise<DraftMarket> {
  const flavor = opts?.flavor ?? 'general'
  const pickCategory = (raw: string) => {
    const c = raw.trim()
    if (allowedCategories.includes(c)) return c
    if (allowedCategories.includes('その他')) return 'その他'
    return defaultCategory
  }

  const claudeKey = process.env.ANTHROPIC_API_KEY?.trim()
  const openaiKey = process.env.OPENAI_API_KEY?.trim()

  if (!claudeKey && !openaiKey) {
    return fallbackDraft(item.title, defaultCategory, opts)
  }

  const catList = allowedCategories.length ? allowedCategories.join(' / ') : defaultCategory

  // 直近タイトル（重複回避用）
  const recentBlock = opts?.recentTitles && opts.recentTitles.length > 0
    ? `\n\n【重複禁止】以下と重複・類似した問いは絶対に作らないこと（直近の問いリスト）:\n${opts.recentTitles.slice(0, 20).map(t => `- ${t}`).join('\n')}`
    : ''

  let userContent: string
  let systemPrompt: string

  // ヒントは最優先指示としてプロンプト冒頭に配置
  const hintPrefix = opts?.hint
    ? `【最重要指示 - 必ず従うこと】\n${opts.hint}\n以下の問いはこの指示を最優先して作成すること。\n\n`
    : ''

  if (item.isTheme) {
    // テーマ（哲学・社会・科学）モード
    systemPrompt = CLAUDE_THEME_SYSTEM
    const hintNote = item.snippet ? `\n参考とする選択肢の方向性: ${item.snippet}` : ''
    userContent = `${hintPrefix}利用可能な category（このいずれかと完全一致）: ${catList}\n\n議論テーマ（これをベースに問いを作ること。タイトルはより鋭く磨くこと）:\n${item.title}${hintNote}${recentBlock}`
  } else {
    // ニュースモード（従来）
    systemPrompt = buildNewsPrompt()
    const flavorNote =
      flavor === 'mlb'
        ? '\nこの見出しは大谷翔平・ドジャース、村上宗隆・鈴木誠也・今永 など、メジャーリーグの日本人選手・球団に関するスポーツ予想です。category は「スポーツ」が利用可能なら優先してください。'
        : ''
    const contextPrefix = opts?.worldContext ? `${opts.worldContext}\n\n` : ''
    userContent = `${hintPrefix}${contextPrefix}利用可能な category（このいずれかと完全一致）: ${catList}\n\nニュース見出し（題材。これをそのまま問いのタイトルにしないこと）:\n${item.title}${flavorNote}${recentBlock}`
  }

  let parsed: Partial<DraftMarket> | null = null

  // Claude 優先（日本語品質が高い）
  if (claudeKey) {
    try {
      parsed = await callClaudeForDraft(userContent, systemPrompt)
    } catch {
      /* fallbackDraft below */
    }
  }

  // OpenAI フォールバック
  if (!parsed && openaiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          temperature: 0.4,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: buildBasePrompt() },
            { role: 'user', content: userContent },
          ],
        }),
      })
      if (res.ok) {
        const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
        const raw = data.choices?.[0]?.message?.content
        if (raw) {
          const p = JSON.parse(raw) as Partial<DraftMarket>
          if (p.title && Array.isArray(p.options) && p.options.length >= 3) parsed = p
        }
      }
    } catch { /* fallback below */ }
  }

  if (!parsed) return fallbackDraft(item.title, defaultCategory, opts)

  const endDays = Math.min(180, Math.max(3, Number(parsed.endDays) || 7))

  let titleRaw = String(parsed.title || '').slice(0, 100).trim()
  // テーマ項目はニュース見出しとのecho判定不要
  if (!item.isTheme && !isBlackburnAwardsTopic(item.title) && titleRaw && isLikelyHeadlineEcho(titleRaw, item.title)) {
    const flavorNoteForRewrite = flavor === 'mlb'
      ? '\nこの見出しはメジャーリーグの日本人選手・球団に関するスポーツ予想です。'
      : ''
    const repaired = await rewriteEchoingTitle(item, titleRaw, catList, flavorNoteForRewrite)
    if (repaired && !isLikelyHeadlineEcho(repaired, item.title)) {
      titleRaw = repaired
    }
  }

  const descRaw = String(parsed.description || '').trim()
  const finalDescription = isBlackburnAwardsTopic(item.title)
    ? BLACKBURN_DESCRIPTION
    : ensureResolutionDescription(descRaw)

  const optsRaw = isBlackburnAwardsTopic(item.title)
    ? BLACKBURN_OPTIONS
    : parsed.options!.slice(0, 5).map((s) => String(s).slice(0, 40))

  const finalTitle = isBlackburnAwardsTopic(item.title)
    ? BLACKBURN_TITLE
    : titleRaw || predictionFallbackTitle(item.title)

  const draft: DraftMarket = {
    title: finalTitle,
    description: finalDescription,
    category: pickCategory(String(parsed.category || defaultCategory)),
    options: optsRaw.length >= 3 ? optsRaw.slice(0, 3) : fallbackDraft(item.title, defaultCategory, opts).options,
    endDays,
    result_date: typeof parsed.result_date === 'string' ? parsed.result_date : undefined,
    // テーマ型は常にアンケート型。ニュース型はClaude判定+日付整合性チェックで決定
    auto_resolve: item.isTheme
      ? true
      : !!(parsed as any).auto_resolve || shouldBeAutoResolve({ title: finalTitle, description: finalDescription, endDays }),
  }
  return draft
}
