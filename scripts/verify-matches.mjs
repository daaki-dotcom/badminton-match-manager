// 組み合わせ生成の検証スクリプト
//
// src/algorithm.ts の generateSingles / generateDoubles を、人数・コート数・ルールを
// 変えながら何度も実行し、生成結果が守るべき条件（不変条件 I1〜I5）を破っていないかを数える。
//
// 使い方:
//   node scripts/verify-matches.mjs                 # 1条件あたり1,000回
//   node scripts/verify-matches.mjs --runs 100      # 回数を減らして試す
//   node scripts/verify-matches.mjs --label after   # 結果ファイル名を変える（既定は before）
//   node scripts/verify-matches.mjs --sizes 35,37 --courts 2,3,4,5,6 --label club-35
//                                                   # 人数とコート数を指定する（既定は下の SIZES と COURTS）
//
// 結果は docs/verify/<label>.json（全条件の集計）と docs/verify/<label>.md（要約）に保存する。
// JSON は容量が大きいので git の管理から外している（.gitignore）。要約の .md だけをコミットする。
//
// しくみ:
// - algorithm.ts は書き換えない。esbuild で読み込むときだけ、ラウンドを確定した直後に
//   「生成のラウンドを記録する1行」を差し込む。差し込む場所が見つからなければ止める
// - ブラウザの confirm / alert は、ここで用意した関数に置き換える（confirm は「続ける」を返す）
// - Math.random は条件ごとに種を固定した乱数に置き換え、修正前後で同じ乱数列を使う
// - 画面（Matches.tsx）と同じ区切り方で「表示のラウンド」を作って検査する。利用者が見ているのはこの区切りだから。
//   修正前の生成結果はコート番号が 0 なので、修正前の画面と同じく先頭から 1, 2, 1, 2… と番号を振る。
//   どちらも「コート番号が前の試合より大きくなければ次のラウンド」としてまとめる（修正後の Matches.tsx と同じ）

import { build } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// ── 引数 ──
const args = process.argv.slice(2)
const argOf = (name, def) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : def
}
const RUNS = parseInt(argOf('--runs', '1000'), 10)
const LABEL = argOf('--label', 'before')

// ── algorithm.ts を読み込む（ラウンド記録の1行を差し込む） ──
const HOOK = 'rounds.push(round)'
const instrumentPlugin = {
  name: 'instrument-algorithm',
  setup(b) {
    b.onLoad({ filter: /src[\\/]algorithm\.ts$/ }, args => {
      const src = readFileSync(args.path, 'utf8')
      const count = src.split(HOOK).length - 1
      // シングルスとダブルスの2か所にあるはず。無ければ記録が取れないので止める
      if (count < 2) throw new Error(`algorithm.ts に "${HOOK}" が ${count} か所しかありません。差し込み位置を見直してください`)
      const patched = src.replaceAll(HOOK, `${HOOK}; (globalThis as any).__verifyRound?.(round)`)
      return { contents: patched, loader: 'ts' }
    })
  },
}

const outFile = resolve(ROOT, 'node_modules/.cache/verify-matches/algorithm.mjs')
mkdirSync(dirname(outFile), { recursive: true })
// algorithm.ts と、区切り文字の知識を持つ matchUtils.ts を1つにまとめて読み込む
await build({
  stdin: {
    contents: "export * from './src/algorithm'; export { splitPlayers } from './src/matchUtils'",
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: outFile,
  plugins: [instrumentPlugin],
  logLevel: 'error',
})
const { generateSingles, generateDoubles, splitPlayers } = await import(pathToFileURL(outFile).href)

// ── ブラウザ関数の置き換え ──
let confirmCalls = 0
let alertMessages = []
globalThis.confirm = () => { confirmCalls++; return true }
globalThis.alert = msg => { alertMessages.push(String(msg)) }

let genRounds = []
globalThis.__verifyRound = round => { genRounds.push(round) }

// ── 種を固定した乱数（mulberry32） ──
function seeded(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const hashStr = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0 }

// ── 検査の部品 ──
const playersOf = m => [...splitPlayers(m.p1), ...splitPlayers(m.p2)]
const pairsOf = m => [splitPlayers(m.p1), splitPlayers(m.p2)].filter(t => t.length === 2)
const pairKey = t => [...t].sort().join('__')
const hasDup = arr => new Set(arr).size !== arr.length

// 画面と同じ「待機人数が1試合分未満なら連続出場の制限を外す」判定（algorithm.ts の shouldRelaxConsec と同じ式）
const relaxedByHeadcount = (n, courts, type) => {
  const per = type === 'singles' ? 2 : 4
  return n - courts * per < per
}

function toDisplayRounds(result, courts) {
  const withCourts = result.every(m => m.court > 0) ? result : result.map((m, i) => ({ ...m, court: (i % courts) + 1 }))
  const rounds = []
  withCourts.forEach((m, i) => {
    if (rounds.length > 0 && m.court > withCourts[i - 1].court) rounds[rounds.length - 1].push(m)
    else rounds.push([m])
  })
  return rounds
}

// 1回分の生成結果を検査して、違反の件数を返す
function inspect(result, rounds, cond) {
  const r = {
    i1Match: 0,        // I1: 1試合に同じ選手が2回
    i2Display: 0,      // I2: 表示のラウンドに同じ選手が2回（同時に2コートに入っている）
    i2Gen: 0,          // I2: 生成のラウンドに同じ選手が2回
    i3Display: 0,      // I3: 表示で連続するラウンドの両方に出ている（延べ人数）
    i3Gen: 0,          // I3: 生成で連続するラウンドの両方に出ている（延べ人数）
    i4Spread: 0,       // I4: 出場回数の最大と最小の差（均等ルールONのときのみ意味を持つ）
    i5RepeatGen: 0,    // I5: 直前の生成ラウンドと同じペア（並び順を揃えて比較）
    i5RepeatGenSameOrder: 0, // 上のうち、名前の並び順まで同じもの
    i5RepeatDisplay: 0,
    partialRounds: 0,  // 最後以外で、コート数に満たない試合数で閉じた生成ラウンド
  }
  for (const m of result) if (hasDup(playersOf(m))) r.i1Match++

  const display = toDisplayRounds(result, cond.courts)
  for (const d of display) if (hasDup(d.flatMap(playersOf))) r.i2Display++
  for (const g of rounds) if (hasDup(g.flatMap(playersOf))) r.i2Gen++

  const consec = list => {
    let c = 0
    for (let k = 1; k < list.length; k++) {
      const prev = new Set(list[k - 1].flatMap(playersOf))
      for (const p of new Set(list[k].flatMap(playersOf))) if (prev.has(p)) c++
    }
    return c
  }
  r.i3Display = consec(display)
  r.i3Gen = consec(rounds)

  const count = {}
  cond.pool.forEach(p => { count[p] = 0 })
  for (const m of result) for (const p of playersOf(m)) count[p] = (count[p] ?? 0) + 1
  const vals = Object.values(count)
  r.i4Spread = Math.max(...vals) - Math.min(...vals)

  if (cond.type === 'doubles') {
    const repeats = (list, sameOrderOut) => {
      let c = 0
      for (let k = 1; k < list.length; k++) {
        const prevKeys = new Set(list[k - 1].flatMap(pairsOf).map(pairKey))
        const prevExact = new Set(list[k - 1].flatMap(pairsOf).map(t => t.join('__')))
        for (const t of list[k].flatMap(pairsOf)) {
          if (prevKeys.has(pairKey(t))) {
            c++
            if (sameOrderOut && prevExact.has(t.join('__'))) sameOrderOut.n++
          }
        }
      }
      return c
    }
    const same = { n: 0 }
    r.i5RepeatGen = repeats(rounds, same)
    r.i5RepeatGenSameOrder = same.n
    r.i5RepeatDisplay = repeats(display)
  }

  for (let k = 0; k < rounds.length - 1; k++) if (rounds[k].length < cond.courts) r.partialRounds++
  return r
}

// ── 条件の組み立て ──
const numList = (v, def) => (v ? v.split(',').map(x => parseInt(x, 10)) : def)
const SIZES = numList(argOf('--sizes'), [4, 5, 6, 7, 8, 9, 10, 12, 16, 20, 24, 30])
const COURTS = numList(argOf('--courts'), [1, 2, 3, 4])
// 試合数の指定は、画面の入力欄の例（1人3試合、シングルス合計10試合、ダブルス合計15試合）に合わせる
const MODES = {
  singles: [
    { mode: 'per', limitPer: 3, limitTotal: 0, isNoneMode: false },
    { mode: 'total', limitPer: 0, limitTotal: 10, isNoneMode: false },
    { mode: 'none', limitPer: 0, limitTotal: 0, isNoneMode: true },
  ],
  doubles: [
    { mode: 'total', limitPer: 0, limitTotal: 15, isNoneMode: false },
    { mode: 'none', limitPer: 0, limitTotal: 0, isNoneMode: true },
  ],
}
const names = n => Array.from({ length: n }, (_, i) => `P${String(i + 1).padStart(2, '0')}`)

const conditions = []
for (const type of ['singles', 'doubles'])
  for (const n of SIZES)
    for (const courts of COURTS)
      for (const ruleEqual of [true, false])
        for (const ruleConsec of [true, false])
          for (const m of MODES[type]) {
            if (type === 'doubles' && n < 4) continue
            conditions.push({ type, n, courts, ruleEqual, ruleConsec, ...m, pool: names(n) })
          }

// ── 実行 ──
const origRandom = Math.random
const rows = []
const t0 = Date.now()
for (const cond of conditions) {
  const id = `${cond.type}/n${cond.n}/c${cond.courts}/eq${+cond.ruleEqual}/cs${+cond.ruleConsec}/${cond.mode}`
  Math.random = seeded(hashStr(id))
  const relaxed = relaxedByHeadcount(cond.n, cond.courts, cond.type)
  const agg = {
    id, ...cond, pool: undefined, relaxedByHeadcount: relaxed,
    runs: RUNS, nullResults: 0, confirmAsked: 0, ms: 0, avgMatches: 0,
    runsWith: { i1Match: 0, i2Display: 0, i2Gen: 0, i3Display: 0, i3Gen: 0, i4Over1: 0, i5RepeatGen: 0, i5RepeatGenSameOrder: 0, i5RepeatDisplay: 0, partialRounds: 0 },
    totals: { i3Display: 0, i3Gen: 0 },
    maxSpread: 0,
  }
  const start = process.hrtime.bigint()
  let matchSum = 0
  for (let k = 0; k < RUNS; k++) {
    confirmCalls = 0; alertMessages = []; genRounds = []
    const fn = cond.type === 'singles' ? generateSingles : generateDoubles
    const result = fn({
      pool: cond.pool, courts: cond.courts, matchType: cond.type,
      ruleEqual: cond.ruleEqual, ruleConsec: cond.ruleConsec,
      limitPer: cond.limitPer, limitTotal: cond.limitTotal, isNoneMode: cond.isNoneMode,
    })
    if (confirmCalls > 0) agg.confirmAsked++
    if (!result) { agg.nullResults++; continue }
    matchSum += result.length
    const r = inspect(result, genRounds, cond)
    for (const key of ['i1Match', 'i2Display', 'i2Gen', 'i3Display', 'i3Gen', 'i5RepeatGen', 'i5RepeatGenSameOrder', 'i5RepeatDisplay', 'partialRounds'])
      if (r[key] > 0) agg.runsWith[key]++
    if (r.i4Spread > 1) agg.runsWith.i4Over1++
    agg.totals.i3Display += r.i3Display
    agg.totals.i3Gen += r.i3Gen
    agg.maxSpread = Math.max(agg.maxSpread, r.i4Spread)
  }
  agg.ms = Number(process.hrtime.bigint() - start) / 1e6
  agg.avgMatches = +(matchSum / Math.max(1, RUNS - agg.nullResults)).toFixed(1)
  rows.push(agg)
}
Math.random = origRandom
const elapsed = ((Date.now() - t0) / 1000).toFixed(1)

// ── 名前の表記ゆれの再現（症状B2） ──
// 出欠フォームは空白を除いた名前で部員か判定するが、出欠には入力した名前のまま書き込む。
// 同じ人の「田中 太郎」と「田中太郎」が両方「参加」になったときの生成結果を調べる
const b2 = (() => {
  const pool = ['田中 太郎', '田中太郎', ...names(6)]
  let sameMatch = 0
  const runs = RUNS
  Math.random = seeded(12345)
  for (let k = 0; k < runs; k++) {
    genRounds = []
    const res = generateDoubles({ pool, courts: 2, matchType: 'doubles', ruleEqual: true, ruleConsec: true, limitPer: 0, limitTotal: 0, isNoneMode: true })
    const norm = s => s.replace(/[ \u3000]/g, '')
    if (res && res.some(m => hasDup(playersOf(m).map(norm)))) sameMatch++
  }
  Math.random = origRandom
  return { pool: pool.join(', '), courts: 2, type: 'doubles', runs, runsWithSamePersonInOneMatch: sameMatch }
})()

// ── 保存 ──
const outDir = resolve(ROOT, 'docs/verify')
mkdirSync(outDir, { recursive: true })
writeFileSync(resolve(outDir, `${LABEL}.json`), JSON.stringify({ runsPerCondition: RUNS, elapsedSec: +elapsed, conditions: rows, b2 }, null, 2))

// 要約（Markdown）
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '-')
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0)
const valid = x => x.runs - x.nullResults
const groups = [
  ['シングルス・連続出場の制限ON・人数による緩和なし', x => x.type === 'singles' && x.ruleConsec && !x.relaxedByHeadcount],
  ['シングルス・連続出場の制限ON・人数による緩和あり', x => x.type === 'singles' && x.ruleConsec && x.relaxedByHeadcount],
  ['シングルス・連続出場の制限OFF', x => x.type === 'singles' && !x.ruleConsec],
  ['ダブルス・連続出場の制限ON・人数による緩和なし', x => x.type === 'doubles' && x.ruleConsec && !x.relaxedByHeadcount],
  ['ダブルス・連続出場の制限ON・人数による緩和あり', x => x.type === 'doubles' && x.ruleConsec && x.relaxedByHeadcount],
  ['ダブルス・連続出場の制限OFF', x => x.type === 'doubles' && !x.ruleConsec],
]
const lines = []
lines.push(`# 組み合わせ生成の検証結果（${LABEL}）`, '')
lines.push(`- 1条件あたりの実行回数：${RUNS}回`, `- 条件の数：${rows.length}`, `- 所要時間：${elapsed}秒`, '')
lines.push('数値は「違反が1回以上あった実行の割合」。分母は結果が出た（nullでない）実行の数。', '')
lines.push('| グループ | 条件数 | I1 1試合に同じ人 | I2 表示ラウンドに同じ人 | I2 生成ラウンドに同じ人 | I3 表示で連続 | I3 生成で連続 | ラウンドが欠けた | I5 直前と同じペア | 結果がnull |')
lines.push('|---|---|---|---|---|---|---|---|---|---|')
for (const [label, f] of groups) {
  const g = rows.filter(f)
  const v = sum(g, valid)
  const isD = g[0]?.type === 'doubles'
  lines.push(`| ${label} | ${g.length} | ${pct(sum(g, x => x.runsWith.i1Match), v)} | ${pct(sum(g, x => x.runsWith.i2Display), v)} | ${pct(sum(g, x => x.runsWith.i2Gen), v)} | ${pct(sum(g, x => x.runsWith.i3Display), v)} | ${pct(sum(g, x => x.runsWith.i3Gen), v)} | ${pct(sum(g, x => x.runsWith.partialRounds), v)} | ${isD ? pct(sum(g, x => x.runsWith.i5RepeatGen), v) : '-'} | ${pct(sum(g, x => x.nullResults), sum(g, x => x.runs))} |`)
}
lines.push('')
lines.push('## I4 均等ルールONで、出場回数の差が2以上になった条件', '')
const eqBad = rows.filter(x => x.ruleEqual && x.runsWith.i4Over1 > 0)
lines.push(`該当 ${eqBad.length} 条件（うち、生成時に「均等にできません」の確認が出た条件 ${eqBad.filter(x => x.confirmAsked > 0).length}）`, '')
lines.push('| 条件 | 発生率 | 最大の差 | 確認が出た |', '|---|---|---|---|')
for (const x of eqBad.sort((a, b) => b.runsWith.i4Over1 / valid(b) - a.runsWith.i4Over1 / valid(a)).slice(0, 30))
  lines.push(`| ${x.id} | ${pct(x.runsWith.i4Over1, valid(x))} | ${x.maxSpread} | ${x.confirmAsked > 0 ? 'はい' : 'いいえ'} |`)
lines.push('')
lines.push('## 現場でよくある条件の抜き出し', '')
lines.push('| 条件 | 人数による緩和 | I2 表示ラウンドに同じ人 | I3 表示で連続 | I3 生成で連続 | ラウンドが欠けた | I5 直前と同じペア（うち並び順も同じ） | 平均試合数 | null | 時間(ms) |')
lines.push('|---|---|---|---|---|---|---|---|---|---|')
const picks = rows.filter(x => x.ruleEqual && x.ruleConsec && x.mode === 'none' &&
  ((x.type === 'doubles' && [[8, 2], [9, 2], [10, 2], [12, 2], [13, 3], [12, 3], [16, 3], [20, 4]].some(([n, c]) => x.n === n && x.courts === c)) ||
   (x.type === 'singles' && [[6, 2], [8, 2], [10, 3], [12, 4]].some(([n, c]) => x.n === n && x.courts === c))))
for (const x of picks)
  lines.push(`| ${x.id} | ${x.relaxedByHeadcount ? 'あり' : 'なし'} | ${pct(x.runsWith.i2Display, valid(x))} | ${pct(x.runsWith.i3Display, valid(x))} | ${pct(x.runsWith.i3Gen, valid(x))} | ${pct(x.runsWith.partialRounds, valid(x))} | ${x.type === 'doubles' ? `${pct(x.runsWith.i5RepeatGen, valid(x))}（${pct(x.runsWith.i5RepeatGenSameOrder, valid(x))}）` : '-'} | ${x.avgMatches} | ${x.nullResults} | ${x.ms.toFixed(0)} |`)
lines.push('')
lines.push('## 名前の表記ゆれ（症状B2）', '')
lines.push(`- プール：${b2.pool}（ダブルス・2コート・指定なし）`)
lines.push(`- 同じ人（空白を除くと同じ名前）が1試合に入った実行：${b2.runsWithSamePersonInOneMatch} / ${b2.runs}回`)
writeFileSync(resolve(outDir, `${LABEL}.md`), lines.join('\n') + '\n')

console.log(lines.join('\n'))
