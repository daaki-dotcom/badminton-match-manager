import { Match } from './types'
import { splitPlayers, joinPlayers } from './matchUtils'

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

interface GenerateOptions {
  pool: string[]
  courts: number
  matchType: 'singles' | 'doubles'
  ruleEqual: boolean
  ruleConsec: boolean
  limitPer: number      // 1人あたり（シングルスのみ）
  limitTotal: number    // 合計上限
  isNoneMode: boolean   // 指定しない
}

function shouldRelaxConsec(pool: string[], courts: number, matchType: 'singles' | 'doubles'): boolean {
  const perMatch = matchType === 'singles' ? 2 : 4
  // 1ラウンドの出場人数と待機人数を計算し、待機人数が1試合分未満なら緩和する
  const sitsOut = pool.length - courts * perMatch
  return sitsOut < perMatch
}

// ── シングルス ──
export function generateSingles(opts: GenerateOptions): Match[] | null {
  const { pool, courts, ruleEqual, ruleConsec, limitPer, limitTotal, isNoneMode } = opts
  const n = pool.length
  const relaxConsec = shouldRelaxConsec(pool, courts, 'singles')

  const allCombos: { p1: string; p2: string }[] = []
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      allCombos.push({ p1: pool[i], p2: pool[j] })

  let targetTotal: number
  if (isNoneMode) {
    targetTotal = allCombos.length
  } else if (limitPer > 0) {
    if (ruleEqual && (n * limitPer) % 2 !== 0) {
      if (!confirm(`${n}人で1人${limitPer}試合は均等にできません。\nこのまま続けますか？`)) return null
    }
    targetTotal = Math.floor(n * limitPer / 2)
  } else if (limitTotal > 0) {
    if (ruleEqual && (limitTotal * 2) % n !== 0) {
      if (!confirm(`合計${limitTotal}試合では全員均等になりません。\nこのまま続けますか？`)) return null
    }
    targetTotal = limitTotal
  } else {
    alert('試合数を指定してください。')
    return null
  }

  return buildSinglesRounds(pool, allCombos, targetTotal, courts, ruleEqual, ruleConsec, relaxConsec, limitPer)
}

function buildSinglesRounds(
  pool: string[],
  allCombos: { p1: string; p2: string }[],
  targetTotal: number,
  courts: number,
  ruleEqual: boolean,
  ruleConsec: boolean,
  relaxConsec: boolean,
  limitPer: number,
): Match[] | null {
  const playCount: Record<string, number> = {}
  pool.forEach(p => { playCount[p] = 0 })
  const generated: { p1: string; p2: string }[] = []
  const rounds: { p1: string; p2: string }[][] = []
  let remaining = shuffle([...allCombos])

  while (generated.length < targetTotal) {
    const minCount = Math.min(...pool.map(p => playCount[p]))
    if (limitPer > 0 && minCount >= limitPer) break

    const round: { p1: string; p2: string }[] = []
    const usedThisRound = new Set<string>()

    const prevRoundPlayers = new Set<string>()
    if (!relaxConsec && ruleConsec && rounds.length > 0) {
      const prev = rounds[rounds.length - 1]
      prev.forEach(m => { prevRoundPlayers.add(m.p1); prevRoundPlayers.add(m.p2) })
    }

    for (let slot = 0; slot < courts && generated.length + round.length < targetTotal; slot++) {
      // 条件を厳しい順に試し、最初に見つかった組を使う。
      // consec：前のラウンドに出た人を避けるか
      // equal：均等ルールONのとき、both = 2人とも出場回数が最少 / one = どちらか1人が最少 / none = 問わない
      // 「one」だけだと、最少の人と多く出ている人の組を許してしまい、合計試合数の指定で回数がそろわない。
      // そこで、1人あたりの上限（limitPer）がないときは、先に「both」を試す。
      // 上限があるときは上限が回数をそろえるので「both」は使わない（使うと終盤の相手が偏り、連続出場が増えるため）
      const useBoth = limitPer === 0
      const passes: { consec: boolean; equal: 'both' | 'one' | 'none' }[] = [
        ...(useBoth ? [{ consec: true, equal: 'both' as const }] : []),   // パス1a：連続不可 + 均等（2人とも最少）
        { consec: true,  equal: 'one' },                                  // パス1b：連続不可 + 均等（1人が最少）
        ...(useBoth ? [{ consec: false, equal: 'both' as const }] : []),  // パス2a：連続不可を緩和
        { consec: false, equal: 'one' },                                  // パス2b
        { consec: false, equal: 'none' },                                 // パス3：均等も緩和
      ]
      const equalOk = (c: { p1: string; p2: string }, level: 'both' | 'one' | 'none') => {
        if (!ruleEqual || level === 'none') return true
        const a = playCount[c.p1] === minCount
        const b = playCount[c.p2] === minCount
        return level === 'both' ? a && b : a || b
      }
      let found = false
      for (const pass of passes) {
        for (let i = 0; i < remaining.length; i++) {
          const c = remaining[i]
          if (usedThisRound.has(c.p1) || usedThisRound.has(c.p2)) continue
          if (pass.consec && (prevRoundPlayers.has(c.p1) || prevRoundPlayers.has(c.p2))) continue
          if (limitPer > 0 && (playCount[c.p1] >= limitPer || playCount[c.p2] >= limitPer)) continue
          if (!equalOk(c, pass.equal)) continue
          remaining.splice(i, 1)
          round.push(c); usedThisRound.add(c.p1); usedThisRound.add(c.p2)
          found = true; break
        }
        if (found) break
      }
      if (!found) break
    }

    if (round.length === 0) {
      remaining = shuffle([...allCombos].filter(c => {
        if (limitPer > 0 && (playCount[c.p1] >= limitPer || playCount[c.p2] >= limitPer)) return false
        return true
      }))
      if (remaining.length === 0) break
      continue
    }

    round.forEach(c => { playCount[c.p1]++; playCount[c.p2]++ })
    rounds.push(round)
    generated.push(...round)

    if (remaining.length === 0 && !limitPer) {
      remaining = shuffle([...allCombos])
    }
  }

  if (!generated.length) { alert('条件を満たす組み合わせが見つかりませんでした。'); return null }
  // 画面がラウンドの区切りを正しく復元できるように、ラウンドの中の順番（1から）をコート番号として付ける。
  // コート数より少ない試合で閉じたラウンドがあっても、画面は「コート番号が1に戻ったら次のラウンド」とまとめる
  return rounds.flatMap(r =>
    r.map((c, i) => ({ ...c, s1: '', s2: '', status: 'wait' as const, court: i + 1 })),
  )
}

// ── ダブルス ──
export function generateDoubles(opts: GenerateOptions): Match[] | null {
  const { pool, courts, ruleEqual, ruleConsec, limitTotal, isNoneMode } = opts
  const n = pool.length
  if (n < 4) { alert('ダブルスには4人以上必要です。'); return null }

  const relaxConsec = shouldRelaxConsec(pool, courts, 'doubles')
  const maxGames = isNoneMode ? 99999 : (limitTotal > 0 ? limitTotal : 99999)

  if (!isNoneMode && ruleEqual && limitTotal > 0 && (limitTotal * 4) % n !== 0) {
    if (!confirm(`合計${limitTotal}試合では全員均等になりません。\nこのまま続けますか？`)) return null
  }

  const playCount: Record<string, number> = {}
  pool.forEach(p => { playCount[p] = 0 })
  const pairCount: Record<string, number> = {}
  const pKey = (a: string, b: string) => [a, b].sort().join('__')
  const getPair = (a: string, b: string) => pairCount[pKey(a, b)] || 0
  const addPair = (a: string, b: string) => { const k = pKey(a, b); pairCount[k] = (pairCount[k] || 0) + 1 }

  const generated: Match[] = []
  const rounds: Match[][] = []
  let failStreak = 0
  const MAX_FAIL = 50

  while (generated.length < maxGames && failStreak < MAX_FAIL) {
    if (isNoneMode && pool.every(p => playCount[p] >= 4)) break

    const round: Match[] = []
    const usedThisRound = new Set<string>()

    const prevRoundPlayers = new Set<string>()
    if (!relaxConsec && ruleConsec && rounds.length > 0) {
      const prev = rounds[rounds.length - 1]
      prev.forEach(m => {
        splitPlayers(m.p1).forEach((p: string) => prevRoundPlayers.add(p))
        splitPlayers(m.p2).forEach((p: string) => prevRoundPlayers.add(p))
      })
    }

    const phase1Done = pool.every(p => playCount[p] >= 1)
    // 直前のラウンドのペア。名前の並び順に依存しないよう、pKey（並べ替えて連結したもの）で持つ
    const prevRoundPairKeys = new Set<string>(
      rounds.length > 0
        ? rounds[rounds.length - 1].flatMap(m => [splitPlayers(m.p1), splitPlayers(m.p2)]).map(t => pKey(t[0], t[1]))
        : [],
    )

    for (let slot = 0; slot < courts && generated.length + round.length < maxGames; slot++) {
      // 出場回数の少ない人から優先する（同じ回数の中はランダム）
      const candidates = shuffle(pool)
        .filter(p => !usedThisRound.has(p))
        .sort((a, b) => playCount[a] - playCount[b])

      if (candidates.length < 4) break

      // 候補の並びから、条件を満たす最初の4人と組み方を探す
      const search = (list: string[], avoidConsec: boolean): { t1: string[]; t2: string[] } | null => {
        for (let ai = 0; ai < list.length; ai++) {
          for (let bi = ai + 1; bi < list.length; bi++) {
            for (let ci = bi + 1; ci < list.length; ci++) {
              for (let di = ci + 1; di < list.length; di++) {
                const four = [list[ai], list[bi], list[ci], list[di]]

                if (avoidConsec && four.some(p => prevRoundPlayers.has(p))) continue

                const opts2 = [
                  { t1: [four[0], four[1]], t2: [four[2], four[3]] },
                  { t1: [four[0], four[2]], t2: [four[1], four[3]] },
                  { t1: [four[0], four[3]], t2: [four[1], four[2]] },
                ]

                const validOpts = opts2.filter(o => {
                  if (!phase1Done) {
                    return getPair(o.t1[0], o.t1[1]) === 0 && getPair(o.t2[0], o.t2[1]) === 0
                  } else {
                    return !prevRoundPairKeys.has(pKey(o.t1[0], o.t1[1])) && !prevRoundPairKeys.has(pKey(o.t2[0], o.t2[1]))
                  }
                })

                if (validOpts.length === 0) continue

                validOpts.sort((a, b) =>
                  (getPair(a.t1[0], a.t1[1]) + getPair(a.t2[0], a.t2[1])) -
                  (getPair(b.t1[0], b.t1[1]) + getPair(b.t2[0], b.t2[1]))
                )
                return validOpts[0]
              }
            }
          }
        }
        return null
      }

      const strictConsec = !relaxConsec && ruleConsec
      // 1. 連続不可の条件で探す
      let bestMatch = search(candidates, strictConsec)
      // 2. 見つからなければ、コートを空けないために連続を許す。
      //    そのときも、前のラウンドで休んでいた人を先に並べて、連続する人をできるだけ少なくする
      if (!bestMatch && strictConsec) {
        const restedFirst = [...candidates].sort((a, b) =>
          Number(prevRoundPlayers.has(a)) - Number(prevRoundPlayers.has(b)) || playCount[a] - playCount[b])
        bestMatch = search(restedFirst, false)
      }

      if (!bestMatch) { failStreak++; break }

      addPair(bestMatch.t1[0], bestMatch.t1[1])
      addPair(bestMatch.t2[0], bestMatch.t2[1])
      bestMatch.t1.forEach(p => { playCount[p]++; usedThisRound.add(p) })
      bestMatch.t2.forEach(p => { playCount[p]++; usedThisRound.add(p) })

      // ラウンドの中の順番（1から）をコート番号として付ける（シングルスと同じ理由）
      round.push({ p1: joinPlayers(bestMatch.t1), p2: joinPlayers(bestMatch.t2), s1: '', s2: '', status: 'wait', court: round.length + 1 })
      failStreak = 0
    }

    if (round.length === 0) { failStreak++; continue }
    rounds.push(round)
    generated.push(...round)
    failStreak = 0
  }

  if (!generated.length) { alert('条件を満たす組み合わせが見つかりませんでした。\n人数・コート数の設定を確認してください。'); return null }
  return generated
}
