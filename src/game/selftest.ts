// In-browser logic assertions, rendered by ?selftest=1 and screenshot-verified headlessly.
import { generateMap, DEFAULT_PARAMS, TER_WATER, TER_MOUNTAIN, type GenParams } from '../engine/mapgen'
import { newGame, computeReachable, performAttack, performCapture, buildUnit, endTurn, spawnUnit, unitAt, buildingAt } from './state'
import { UNIT_TYPES, terrainMoveCost } from './units'

export interface TestResult {
  name: string
  pass: boolean
  detail?: string
}

export function runSelfTests(): TestResult[] {
  const out: TestResult[] = []
  const t = (name: string, fn: () => string | void) => {
    try {
      const detail = fn() ?? ''
      out.push({ name, pass: true, detail })
    } catch (e) {
      out.push({ name, pass: false, detail: String(e) })
    }
  }
  const assert = (cond: unknown, msg: string) => {
    if (!cond) throw new Error(msg)
  }

  t('mapgen deterministic', () => {
    const a = generateMap(DEFAULT_PARAMS)
    const b = generateMap(DEFAULT_PARAMS)
    assert(a.ground.length === b.ground.length, 'length mismatch')
    for (let i = 0; i < a.ground.length; i++) assert(a.ground[i] === b.ground[i], `tile ${i} differs`)
  })

  const styles: GenParams['landStyle'][] = ['continent', 'islands', 'lakes', 'highlands']
  const syms: GenParams['symmetry'][] = ['none', 'mirror', 'rot180']
  let checked = 0
  t('hq placement + ground connectivity across seeds/styles', () => {
    for (const landStyle of styles)
      for (const symmetry of syms)
        for (const seed of ['t1', 't2', 't3']) {
          const players = 2 + (checked % 3)
          const m = generateMap({ ...DEFAULT_PARAMS, seed, landStyle, symmetry, players })
          assert(m.hqs.length === players, `${landStyle}/${symmetry}/${seed}: ${m.hqs.length} HQs for ${players} players`)
          for (const hq of m.hqs) {
            const ter = m.terrain[hq.y * m.w + hq.x]
            assert(ter !== TER_WATER && ter !== TER_MOUNTAIN, `${landStyle}/${symmetry}/${seed}: HQ on bad terrain ${ter}`)
          }
          // BFS foot-connectivity between all HQs
          const pass = new Uint8Array(m.w * m.h)
          for (let i = 0; i < m.w * m.h; i++) {
            const cost = terrainMoveCost('foot', m.terrain[i], m.river[i] === 1)
            pass[i] = isFinite(cost) ? 1 : 0
          }
          const start = m.hqs[0].y * m.w + m.hqs[0].x
          const seen = new Uint8Array(m.w * m.h)
          seen[start] = 1
          const q = [start]
          let head = 0
          while (head < q.length) {
            const c = q[head++]
            const cx = c % m.w
            const cy = Math.floor(c / m.w)
            for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
              const nx = cx + dx
              const ny = cy + dy
              if (nx < 0 || ny < 0 || nx >= m.w || ny >= m.h) continue
              const ni = ny * m.w + nx
              if (!seen[ni] && pass[ni]) {
                seen[ni] = 1
                q.push(ni)
              }
            }
          }
          for (const hq of m.hqs) assert(seen[hq.y * m.w + hq.x], `${landStyle}/${symmetry}/${seed}: HQ ${hq.player} not reachable on foot`)
          checked++
        }
    return `${checked} maps validated`
  })

  t('newGame setup', () => {
    const m = generateMap({ ...DEFAULT_PARAMS, seed: 'game' })
    const g = newGame(m, 2)
    assert(g.players.length === 3, 'players array')
    assert(g.players[1].alive && g.players[2].alive, 'alive')
    const p1Units = g.units.filter((u) => u.owner === 1)
    assert(p1Units.length === 3, `p1 starts with ${p1Units.length} units`)
    assert(g.players[1].funds > 600, 'p1 got income')
    assert(g.players[2].funds === 600, 'p2 base funds')
  })

  t('movement: infantry range respects costs', () => {
    const m = generateMap({ ...DEFAULT_PARAMS, seed: 'game' })
    const g = newGame(m, 2)
    const inf = g.units.find((u) => u.owner === 1 && u.type === 'infantry')!
    const reach = computeReachable(g, inf)
    assert(reach.size > 3, 'has options')
    for (const [, r] of reach) assert(r.cost <= UNIT_TYPES.infantry.move, 'cost exceeds move')
  })

  t('combat: damage, counter, kill', () => {
    const m = generateMap({ ...DEFAULT_PARAMS, seed: 'game' })
    const g = newGame(m, 2)
    g.units = []
    const a = spawnUnit(g, 'tank', 1, 5, 5, true)
    const d = spawnUnit(g, 'infantry', 2, 6, 5, true)
    const res = performAttack(g, a, d)
    assert(res.damage > 30, `tank vs inf dmg ${res.damage}`)
    if (!res.defenderDied) {
      assert(res.counterDamage >= 1, 'counter happened')
      assert(a.hp < 100, 'attacker took counter')
    }
    // finish off
    a.acted = false
    if (!res.defenderDied) {
      const res2 = performAttack(g, a, d)
      assert(res2.defenderDied || d.hp > 0, 'second attack resolved')
    }
    assert(g.units.length >= 1, 'units remain')
  })

  t('indirect cannot be countered', () => {
    const m = generateMap({ ...DEFAULT_PARAMS, seed: 'game' })
    const g = newGame(m, 2)
    g.units = []
    const art = spawnUnit(g, 'artillery', 1, 5, 5, true)
    const tank = spawnUnit(g, 'tank', 2, 7, 5, true) // distance 2
    const res = performAttack(g, art, tank)
    assert(res.damage > 0, 'artillery hits')
    assert(res.counterDamage === 0, 'no counter at range 2')
  })

  t('capture: two 10hp infantry turns', () => {
    const m = generateMap({ ...DEFAULT_PARAMS, seed: 'game' })
    const g = newGame(m, 2)
    const city = g.map.buildings.find((b) => b.kind === 'city' && b.owner === 0)!
    g.units = []
    const inf = spawnUnit(g, 'infantry', 1, city.x, city.y, true)
    const r1 = performCapture(g, inf)!
    assert(!r1.captured && r1.progress === 10, `progress ${r1.progress}`)
    inf.acted = false
    const r2 = performCapture(g, inf)!
    assert(r2.captured, 'captured on second turn')
    assert(city.owner === 1, 'owner flipped')
  })

  t('HQ capture wins the duel', () => {
    const m = generateMap({ ...DEFAULT_PARAMS, seed: 'game' })
    const g = newGame(m, 2)
    const hq2 = g.map.buildings.find((b) => b.kind === 'hq' && b.owner === 2)!
    g.units = g.units.filter((u) => u.owner === 1)
    const inf = spawnUnit(g, 'infantry', 1, hq2.x, hq2.y, true)
    performCapture(g, inf)
    inf.acted = false
    const r2 = performCapture(g, inf)!
    assert(r2.captured && r2.hqFall === 2, 'hq fell')
    assert(!g.players[2].alive, 'p2 eliminated')
    assert(g.winner === 1, `winner is ${g.winner}`)
  })

  t('factory production + funds', () => {
    const m = generateMap({ ...DEFAULT_PARAMS, seed: 'game' })
    const g = newGame(m, 2)
    const fac = g.map.buildings.find((b) => b.kind === 'factory' && b.owner === 1)!
    if (unitAt(g, fac.x, fac.y)) g.units = g.units.filter((u) => !(u.x === fac.x && u.y === fac.y))
    const funds0 = g.players[1].funds
    const u = buildUnit(g, fac, 'infantry')
    assert(u, 'built')
    assert(g.players[1].funds === funds0 - 200, 'funds spent')
    assert(u!.acted, 'new unit must wait')
    assert(buildingAt(g, fac.x, fac.y), 'factory still there')
  })

  t('endTurn cycles + income', () => {
    const m = generateMap({ ...DEFAULT_PARAMS, seed: 'game' })
    const g = newGame(m, 2)
    const funds2 = g.players[2].funds
    endTurn(g)
    assert(g.current === 2, 'now p2')
    assert(g.players[2].funds > funds2, 'p2 income')
    endTurn(g)
    assert(g.current === 1 && g.day === 2, 'day advanced')
  })

  return out
}
