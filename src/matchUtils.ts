import { Match } from './types'

// ダブルスの組を「田中 / 鈴木」の形で1つの文字列にして保存している。
// この区切りの知識はこのファイルだけに持たせ、他の場所は必ずここの関数を通す。
const PLAYER_SEP = ' / '

export const splitPlayers = (s: string): string[] => s.split(PLAYER_SEP)
export const joinPlayers = (names: string[]): string => names.join(PLAYER_SEP)

// その名前の人が、この試合に出ているか
export const matchHasPlayer = (m: Match, name: string): boolean =>
  splitPlayers(m.p1).includes(name) || splitPlayers(m.p2).includes(name)

// 名前から空白（半角・全角）を取り除く。
// 「山田 一郎」と「山田一郎」のような表記ゆれで、同じ人が別人として扱われるのを防ぐ
export const stripNameSpaces = (name: string): string => name.replace(/[ \u3000]/g, '')

// 入力された名前を、登録済みの名前に合わせる。
// 空白を除いて一致する登録済みの名前があればそれを返し、なければ空白を除いた名前を返す
export const resolvePlayerName = (input: string, registeredNames: string[]): string => {
  const key = stripNameSpaces(input.trim())
  return registeredNames.find(n => stripNameSpaces(n) === key) ?? key
}

// 空白を除くと同じになる名前の組を返す（例：[["山田 一郎", "山田一郎"]]）
export const findSpaceVariantNames = (names: string[]): string[][] => {
  const groups = new Map<string, string[]>()
  names.forEach(n => {
    const key = stripNameSpaces(n)
    groups.set(key, [...(groups.get(key) ?? []), n])
  })
  return [...groups.values()].filter(g => g.length > 1)
}

// 区切り文字「/」を含む名前は、組み合わせの文字列を壊すため登録させない
export const isValidPlayerName = (name: string): boolean => !name.includes('/')
export const INVALID_NAME_MESSAGE = '名前に「/」は使えません'

// 表示用のサンプル参加者。一覧には出すが、組み合わせ・削除など実際の処理には関わらせない
export const SAMPLE_NAMES = ['田中太郎']
export const isSampleName = (name: string): boolean => SAMPLE_NAMES.includes(name.replace(/[ 　]/g, ''))

// 名前をキーにしたデータからサンプル参加者を取り除く
export const withoutSample = <T,>(obj: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(obj).filter(([n]) => !isSampleName(n)))
