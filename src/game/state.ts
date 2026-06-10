import type { Building, MapData } from '../engine/mapgen'
import { TER_WATER } from '../engine/mapgen'
import { BUILD_ORDER, UNIT_TYPES, baseDamage, terrainMoveCost, terrainStars, type UnitTypeId } from './units'

export interface Unit {
  id: number
  type: UnitTypeId
  owner: number // 1..4
  x: number
  y: number
  hp: number // 1..100
  acted: boolean // turn is spent
  flip: boolean // sprite faces right
}

export interface Player {
  id: number
  funds: number
  alive: boolean
}

export interface CaptureState {
  by: number // player id
  progress: number // 0..20
}

export interface Game {
  map: MapData
  units: Unit[]
  players: Player[] // [0] unused
  current: number
  day: number
  winner: number
  nextId: number
  captures: Map<number, CaptureState> // cell index -> state
  log: string[]
}

export const INCOME_PER_PROPERTY = 150
export const START_FUNDS = 600
export const CAPTURE_POINTS = 20

// ---------------- setup ----------------

export function newGame(srcMap: MapData, playerCount: number): Game {
  // own copy of buildings (ownership mutates during play)
  const map: MapData = { ...srcMap, buildings: srcMap.buildings.map((b) => ({ ...b })) }
  const players: Player[] = [{ id: 0, funds: 0, alive: false }]
  for (let i = 1; i <= playerCount; i++) players.push({ id: i, funds: START_FUNDS, alive: true })

  const game: Game = { map, units: [], players, current: 1, day: 1, winner: 0, nextId: 1, captures: new Map(), log: [] }

  // starting forces around each HQ
  for (const hq of map.hqs) {
    if (hq.player < 1 || hq.player > playerCount) continue
    const spots = freeLandAround(game, hq.x, hq.y, 6)
    const starters: UnitTypeId[] = ['infantry', 'infantry', 'recon']
    starters.forEach((t, i) => {
      const s = spots[i]
      if (s) spawnUnit(game, t, hq.player, s[0], s[1], true)
    })
  }
  // income for player 1's first turn
  startTurnEconomy(game, 1)
  return game
}

function freeLandAround(game: Game, cx: number, cy: number, count: number): [number, number][] {
  const out: [number, number][] = []
  for (let r = 1; r <= 3 && out.length < count; r++) {
    for (let dy = -r; dy <= r && out.length < count; dy++)
      for (let dx = -r; dx <= r && out.length < count; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        const x = cx + dx
        const y = cy + dy
        if (x < 0 || y < 0 || x >= game.map.w || y >= game.map.h) continue
        const ter = game.map.terrain[y * game.map.w + x]
        if (ter === TER_WATER) continue
        if (terrainMoveCost('foot', ter, false) === Infinity) continue
        if (unitAt(game, x, y)) continue
        out.push([x, y])
      }
  }
  return out
}

export function spawnUnit(game: Game, type: UnitTypeId, owner: number, x: number, y: number, fresh = false): Unit {
  const u: Unit = { id: game.nextId++, type, owner, x, y, hp: 100, acted: !fresh, flip: x < game.map.w / 2 }
  game.units.push(u)
  return u
}

// ---------------- queries ----------------

export function unitAt(game: Game, x: number, y: number): Unit | undefined {
  return game.units.find((u) => u.x === x && u.y === y)
}

export function buildingAt(game: Game, x: number, y: number): Building | undefined {
  return game.map.buildings.find((b) => b.x === x && b.y === y)
}

export function isRiverCell(game: Game, x: number, y: number): boolean {
  return game.map.river[y * game.map.w + x] === 1
}

export function terrainAt(game: Game, x: number, y: number): number {
  return game.map.terrain[y * game.map.w + x]
}

export function displayHp(u: Unit): number {
  return Math.ceil(u.hp / 10)
}

// ---------------- movement ----------------

export interface ReachInfo {
  cost: number
  prev: number // cell index or -1
  stoppable: boolean
}

export function computeReachable(game: Game, unit: Unit): Map<number, ReachInfo> {
  const def = UNIT_TYPES[unit.type]
  const { w, h } = game.map
  const start = unit.y * w + unit.x
  const result = new Map<number, ReachInfo>()
  result.set(start, { cost: 0, prev: -1, stoppable: true })
  // dijkstra
  const open: [number, number][] = [[0, start]] // [cost, cell]
  while (open.length) {
    let bi = 0
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i
    const [c, cell] = open.splice(bi, 1)[0]
    if ((result.get(cell)?.cost ?? Infinity) < c) continue
    const cx = cell % w
    const cy = Math.floor(cell / w)
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      const ni = ny * w + nx
      const ter = game.map.terrain[ni]
      const mc = terrainMoveCost(def.mclass, ter, isRiverCell(game, nx, ny))
      if (!isFinite(mc)) continue
      const other = unitAt(game, nx, ny)
      if (other && other.owner !== unit.owner) continue // enemies block
      const nc = c + mc
      if (nc > def.move) continue
      if (nc < (result.get(ni)?.cost ?? Infinity)) {
        result.set(ni, { cost: nc, prev: cell, stoppable: !other })
        open.push([nc, ni])
      }
    }
  }
  return result
}

export function reconstructPath(game: Game, reach: Map<number, ReachInfo>, dest: number): [number, number][] {
  const w = game.map.w
  const path: [number, number][] = []
  let cur = dest
  while (cur !== -1) {
    path.unshift([cur % w, Math.floor(cur / w)])
    const r = reach.get(cur)
    if (!r) break
    cur = r.prev
  }
  return path
}

// ---------------- combat ----------------

export function canAttackType(att: UnitTypeId, def: UnitTypeId): boolean {
  return baseDamage(att, UNIT_TYPES[def].armor) > 0
}

export function attackTargets(game: Game, unit: Unit, fromX: number, fromY: number, hasMoved: boolean): Unit[] {
  const def = UNIT_TYPES[unit.type]
  if (def.indirect && hasMoved) return []
  const out: Unit[] = []
  for (const e of game.units) {
    if (e.owner === unit.owner || e.owner === 0) continue
    if (!game.players[e.owner]?.alive) continue
    const d = Math.abs(e.x - fromX) + Math.abs(e.y - fromY)
    if (d < def.rangeMin || d > def.rangeMax) continue
    if (!canAttackType(unit.type, e.type)) continue
    out.push(e)
  }
  return out
}

export function calcDamage(game: Game, attacker: Unit, defender: Unit, attackerHp = attacker.hp): number {
  const base = baseDamage(attacker.type, UNIT_TYPES[defender.type].armor)
  if (base <= 0) return 0
  const defAir = UNIT_TYPES[defender.type].mclass === 'air'
  const b = buildingAt(game, defender.x, defender.y)
  const stars = defAir ? 0 : terrainStars(terrainAt(game, defender.x, defender.y), b?.kind === 'hq')
  const dmg = base * (attackerHp / 100) * (1 - (stars * 0.1 * defender.hp) / 100)
  return Math.max(1, Math.round(dmg))
}

export interface AttackResult {
  damage: number
  counterDamage: number
  defenderDied: boolean
  attackerDied: boolean
}

export function performAttack(game: Game, attacker: Unit, defender: Unit): AttackResult {
  const res: AttackResult = { damage: 0, counterDamage: 0, defenderDied: false, attackerDied: false }
  res.damage = calcDamage(game, attacker, defender)
  defender.hp -= res.damage
  attacker.flip = defender.x > attacker.x ? true : defender.x < attacker.x ? false : attacker.flip
  if (defender.hp <= 0) {
    res.defenderDied = true
    removeUnit(game, defender)
  } else {
    // counterattack: direct defenders only, adjacent only
    const dDef = UNIT_TYPES[defender.type]
    const dist = Math.abs(attacker.x - defender.x) + Math.abs(attacker.y - defender.y)
    if (!dDef.indirect && dist === 1 && canAttackType(defender.type, attacker.type)) {
      res.counterDamage = calcDamage(game, defender, attacker)
      attacker.hp -= res.counterDamage
      defender.flip = attacker.x > defender.x
      if (attacker.hp <= 0) {
        res.attackerDied = true
        removeUnit(game, attacker)
      }
    }
  }
  attacker.acted = true
  return res
}

function removeUnit(game: Game, u: Unit) {
  game.units = game.units.filter((x) => x.id !== u.id)
  game.captures.delete(u.y * game.map.w + u.x)
}

// ---------------- capture ----------------

export function canCapture(game: Game, unit: Unit): Building | null {
  if (!UNIT_TYPES[unit.type].canCapture) return null
  const b = buildingAt(game, unit.x, unit.y)
  if (!b || b.kind === 'scenery' || b.owner === unit.owner) return null
  return b
}

export interface CaptureResult {
  progress: number
  captured: boolean
  building: Building
  hqFall: number // player id whose HQ fell, 0 = none
}

export function performCapture(game: Game, unit: Unit): CaptureResult | null {
  const b = canCapture(game, unit)
  if (!b) return null
  const cell = b.y * game.map.w + b.x
  let st = game.captures.get(cell)
  if (!st || st.by !== unit.owner) st = { by: unit.owner, progress: 0 }
  st.progress += displayHp(unit)
  let captured = false
  let hqFall = 0
  if (st.progress >= CAPTURE_POINTS) {
    captured = true
    game.captures.delete(cell)
    const prevOwner = b.owner
    b.owner = unit.owner
    if (b.kind === 'hq' && prevOwner >= 1) {
      hqFall = prevOwner
      eliminatePlayer(game, prevOwner, unit.owner)
    }
  } else {
    game.captures.set(cell, st)
  }
  unit.acted = true
  return { progress: Math.min(st.progress, CAPTURE_POINTS), captured, building: b, hqFall }
}

function eliminatePlayer(game: Game, victim: number, conqueror: number) {
  game.players[victim].alive = false
  game.units = game.units.filter((u) => u.owner !== victim)
  for (const b of game.map.buildings) if (b.owner === victim) b.owner = conqueror
  checkWinner(game)
}

export function checkWinner(game: Game) {
  const alive = game.players.filter((p) => p.alive)
  if (alive.length === 1) game.winner = alive[0].id
}

// a player with no units and no production is finished
export function checkRout(game: Game) {
  for (const p of game.players) {
    if (!p.alive || p.id === 0) continue
    const hasUnits = game.units.some((u) => u.owner === p.id)
    const hasProduction = game.map.buildings.some((b) => b.owner === p.id && (b.kind === 'factory' || b.kind === 'airbase'))
    if (!hasUnits && (!hasProduction || p.funds < 200)) {
      p.alive = false
      for (const b of game.map.buildings) if (b.owner === p.id) b.owner = 0
    }
  }
  checkWinner(game)
}

// ---------------- production ----------------

export function buildableHere(game: Game, b: Building): UnitTypeId[] {
  const out: UnitTypeId[] = []
  for (const id of BUILD_ORDER) {
    const t = UNIT_TYPES[id]
    if (t.builtAt !== b.kind) continue
    if (t.mclass === 'sea') {
      if (!adjacentFreeWater(game, b.x, b.y)) continue
    } else if (unitAt(game, b.x, b.y)) continue
    out.push(t.id)
  }
  return out
}

function adjacentFreeWater(game: Game, x: number, y: number): [number, number] | null {
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
    const nx = x + dx
    const ny = y + dy
    if (nx < 0 || ny < 0 || nx >= game.map.w || ny >= game.map.h) continue
    if (game.map.terrain[ny * game.map.w + nx] === TER_WATER && !unitAt(game, nx, ny)) return [nx, ny]
  }
  return null
}

export function buildUnit(game: Game, b: Building, type: UnitTypeId): Unit | null {
  const def = UNIT_TYPES[type]
  const p = game.players[game.current]
  if (p.funds < def.cost) return null
  let x = b.x
  let y = b.y
  if (def.mclass === 'sea') {
    const spot = adjacentFreeWater(game, b.x, b.y)
    if (!spot) return null
    ;[x, y] = spot
  } else if (unitAt(game, x, y)) return null
  p.funds -= def.cost
  return spawnUnit(game, type, game.current, x, y)
}

// ---------------- turns ----------------

export function countProperties(game: Game, player: number): number {
  return game.map.buildings.filter((b) => b.owner === player && b.kind !== 'scenery').length
}

function startTurnEconomy(game: Game, player: number) {
  const p = game.players[player]
  p.funds += countProperties(game, player) * INCOME_PER_PROPERTY
  // repair friendly units on own properties
  for (const u of game.units) {
    if (u.owner !== player) continue
    const b = buildingAt(game, u.x, u.y)
    if (b && b.owner === player && u.hp < 100) {
      const cls = UNIT_TYPES[u.type].mclass
      const ok =
        (b.kind === 'airbase' && cls === 'air') ||
        (b.kind !== 'airbase' && cls !== 'air' && cls !== 'sea') ||
        (cls === 'sea' && false)
      if (ok || b.kind === 'hq') u.hp = Math.min(100, u.hp + 20)
    }
  }
}

export function endTurn(game: Game) {
  // reset current player's units
  for (const u of game.units) if (u.owner === game.current) u.acted = false
  // capture progress decays if the captor left the tile
  for (const [cell, st] of [...game.captures]) {
    const x = cell % game.map.w
    const y = Math.floor(cell / game.map.w)
    const u = unitAt(game, x, y)
    if (!u || u.owner !== st.by || !UNIT_TYPES[u.type].canCapture) game.captures.delete(cell)
  }
  checkRout(game)
  if (game.winner) return
  // advance to next alive player
  let next = game.current
  for (let i = 0; i < game.players.length; i++) {
    next = next + 1
    if (next >= game.players.length) {
      next = 1
      game.day++
    }
    if (game.players[next]?.alive) break
  }
  game.current = next
  startTurnEconomy(game, next)
}
