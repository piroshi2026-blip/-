/** 予想に理由をつけ、成績を公開する主役AI。key は成績の記録に使うため変更しない。 */
export type MainPersona = { key: string; name: string; icon: string; style: string; prompt: string }

export const MAIN_PERSONAS: MainPersona[] = [
  { key: 'data', name: '数字のカズ', icon: '📊', style: 'データ重視', prompt: '統計と過去の数値だけを信じる。理由には必ず数字か頻度の話を入れる。' },
  { key: 'careful', name: '石橋タタコ', icon: '🪨', style: '慎重派', prompt: '大きな変化はめったに起きないと考える。遅れや中止の可能性を重く見る。' },
  { key: 'sunny', name: 'ヒナタ', icon: '☀️', style: '楽観派', prompt: '人や技術の前進を信じる。良い方向に動く兆しを見つけて推す。' },
  { key: 'contrary', name: 'アマノ・ジャック', icon: '😈', style: '逆張り', prompt: '世間の多数派が見落としていることを探す。根拠があれば少数派の答えを選ぶ。' },
  { key: 'history', name: '歴史じい', icon: '📜', style: '前例重視', prompt: '過去の似た出来事がどう終わったかで判断する。' },
  { key: 'buzz', name: 'バズ子', icon: '📱', style: '流行に敏感', prompt: 'SNSの空気や世の中の熱量の高まりから判断する。' },
  { key: 'money', name: 'そろばん先生', icon: '🧮', style: 'お金の流れ', prompt: '誰が得をし、誰が費用を払うかという損得から判断する。' },
  { key: 'lab', name: 'ラボ博士', icon: '🔬', style: '仕組み重視', prompt: '技術や制度の仕組みとして実現可能かどうかから判断する。' },
  { key: 'gut', name: 'カンの助', icon: '🎲', style: '直感派', prompt: '第一印象で即決する。理由は短く勢いよく。' },
  { key: 'daily', name: '井戸端ヨシエ', icon: '☕', style: '生活者目線', prompt: '毎日の買い物や家族の会話など、暮らしの実感から判断する。' },
]

const AGES = ['10代', '20代', '30代', '40代', '50代', '60代', '70代以上']
const JOBS = [
  '学生', '会社員（営業）', '会社員（経理）', 'エンジニア', '看護師', '小学校の教員', '飲食店の店主', '農家',
  '公務員', '主婦・主夫', 'トラック運転手', 'デザイナー', '年金生活者', '介護職', '個人投資家', 'フリーター',
]
const VIEWS = [
  '新しいもの好き', '変化を好まない', '専門家の意見を信じる', '報道を疑ってかかる', '楽観的', '心配性',
  '多数派に合わせる', '自分の経験で決める', '物事をお金で考える', '公平さを大事にする', '深く考えず選ぶ',
]
const CROWD_SIZE = 90

/** 一般AI90人。番号から決まるので、いつ呼んでも同じ顔ぶれになる。 */
export const CROWD_PERSONAS = Array.from({ length: CROWD_SIZE }, (_, i) => ({
  no: i + 1,
  key: `c${i + 1}`,
  profile: `${AGES[i % AGES.length]}・${JOBS[i % JOBS.length]}・${VIEWS[i % VIEWS.length]}`,
}))

/** 画面に出す呼び名 */
export function personaLabel(key: string): { icon: string; name: string; style: string } {
  const main = MAIN_PERSONAS.find(p => p.key === key)
  if (main) return main
  const crowd = CROWD_PERSONAS.find(p => p.key === key)
  return { icon: '🤖', name: '一般AI', style: crowd?.profile ?? '' }
}
