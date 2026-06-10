import { mulberry32, hashStr, fbm, shuffle, pick, type RNG } from './rng'
import * as T from './tiles'

// ---------------- public types ----------------

export type LandStyle = 'continent' | 'islands' | 'lakes' | 'highlands'
export type Symmetry = 'none' | 'mirror' | 'rot180'

export interface GenParams {
  seed: string
  width: number
  height: number
  players: number // 2..4
  landmass: number // 0..1 (how much land)
  landStyle: LandStyle
  mountains: number // 0..1
  forests: number // 0..1
  rivers: number // 0..8 count
  towns: number // 0..14 count
  roads: number // 0..1 extra loop density
  scars: number // 0..1 battle damage
  decoration: number // 0..1 grass variation
  symmetry: Symmetry
}

export const DEFAULT_PARAMS: GenParams = {
  seed: 'frontline',
  width: 44,
  height: 28,
  players: 2,
  landmass: 0.62,
  landStyle: 'continent',
  mountains: 0.45,
  forests: 0.5,
  rivers: 3,
  towns: 7,
  roads: 0.45,
  scars: 0.25,
  decoration: 0.6,
  symmetry: 'mirror',
}

export type BuildingKind = 'hq' | 'city' | 'factory' | 'airbase' | 'scenery'

export interface Building {
  x: number
  y: number
  kind: BuildingKind
  owner: number // 0 = neutral, 1..4 player factions
  sprite: number // sprite offset within faction row (scenery variety)
}

// gameplay terrain classes
export const TER_PLAIN = 0
export const TER_FOREST = 1
export const TER_MOUNTAIN = 2
export const TER_WATER = 3
export const TER_ROAD = 4
export const TER_BRIDGE = 5
export const TER_RUIN = 6
export const TER_PROP = 7 // building cell

export interface MapData {
  w: number
  h: number
  ground: Uint16Array // base tile ids
  overlay: Int16Array // decor tile ids, -1 = none
  shadowUnder: Uint8Array // 1 = draw bridge shadow tile on this water cell
  terrain: Uint8Array // TER_*
  river: Uint8Array // 1 = this water cell is a fordable river channel
  buildings: Building[]
  hqs: { x: number; y: number; player: number }[]
  factorySpawns: { x: number; y: number; player: number }[]
}

// ---------------- helpers ----------------

const N4 = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const

class Grid {
  w: number
  h: number
  d: Uint8Array
  constructor(w: number, h: number) {
    this.w = w
    this.h = h
    this.d = new Uint8Array(w * h)
  }
  get(x: number, y: number, oob = 0): number {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return oob
    return this.d[y * this.w + x]
  }
  set(x: number, y: number, v: number) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return
    this.d[y * this.w + x] = v
  }
}

function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx
  const dy = ay - by
  return dx * dx + dy * dy
}

// ---------------- generator ----------------

export function generateMap(p: GenParams): MapData {
  const w = p.width
  const h = p.height
  const seed = hashStr(p.seed || 'seed')
  const rng = mulberry32(seed)

  const mirror = (x: number, y: number): [number, number] =>
    p.symmetry === 'mirror' ? [w - 1 - x, y] : [w - 1 - x, h - 1 - y]
  const sym = p.symmetry !== 'none'

  // ---- elevation & fields ----
  const scale = Math.max(w, h) / 3.1
  const elev = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let e = fbm(x / scale, y / scale, seed, 5)
      // shaping
      const nx = (x / (w - 1)) * 2 - 1
      const ny = (y / (h - 1)) * 2 - 1
      const edge = Math.max(Math.abs(nx), Math.abs(ny)) // 0 center, 1 edge
      const radial = Math.sqrt(nx * nx + ny * ny) / Math.SQRT2
      switch (p.landStyle) {
        case 'continent':
          e = e * 0.75 + 0.42 - Math.pow(radial, 2.1) * 0.55
          break
        case 'islands':
          e = e * 0.9 - 0.06 - Math.pow(radial, 2.4) * 0.18
          break
        case 'lakes':
          e = e * 0.8 + 0.18 + Math.pow(edge, 1.6) * 0.22
          break
        case 'highlands':
          e = e * 0.85 + 0.3 + Math.pow(edge, 2) * 0.1
          break
      }
      elev[y * w + x] = e
    }
  }
  if (sym) {
    // symmetric elevation: copy first half onto second
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [mx, my] = mirror(x, y)
        if (my * w + mx > y * w + x) elev[my * w + mx] = elev[y * w + x]
      }
  }

  // sea level from landmass param (quantile-based so slider is predictable)
  const sorted = Array.from(elev).sort((a, b) => a - b)
  const waterFrac = Math.min(0.92, Math.max(0.04, 1 - p.landmass))
  const seaLevel = sorted[Math.floor(sorted.length * waterFrac)]

  const water = new Grid(w, h)
  for (let i = 0; i < w * h; i++) water.d[i] = elev[i] < seaLevel ? 1 : 0

  // smooth coastline (majority cellular automata)
  for (let pass = 0; pass < 2; pass++) {
    const next = new Uint8Array(water.d)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let n = 0
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue
            n += water.get(x + dx, y + dy, water.get(x, y))
          }
        if (n >= 5) next[y * w + x] = 1
        else if (n <= 2) next[y * w + x] = 0
      }
    water.d = next
  }

  // remove tiny lakes & islands (flood fill)
  fillSmallRegions(water, 1, 5, 0) // lakes smaller than 5 -> land
  fillSmallRegions(water, 0, 4, 1) // islands smaller than 4 -> water

  // ---- mountains & forests (quantile-calibrated so sliders behave predictably) ----
  const mountain = new Grid(w, h)
  const forest = new Grid(w, h)
  {
    const mScale = scale * 0.55
    const fScale = scale * 0.7
    const mField = new Float32Array(w * h)
    const fField = new Float32Array(w * h)
    const landValsM: number[] = []
    const landValsF: number[] = []
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (water.get(x, y)) continue
        // ridged noise -> mountain ranges along crests, boosted by elevation
        const n = fbm(x / mScale + 40, y / mScale + 40, seed ^ 0x9e37, 4)
        const ridge = 1 - Math.abs(2 * n - 1)
        mField[i] = ridge * 0.7 + (elev[i] - seaLevel) * 1.3
        fField[i] = fbm(x / fScale + 90, y / fScale + 90, seed ^ 0x51f1, 4)
        landValsM.push(mField[i])
        landValsF.push(fField[i])
      }
    landValsM.sort((a, b) => a - b)
    landValsF.sort((a, b) => a - b)
    const q = (arr: number[], frac: number) => arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * frac))] : Infinity
    const mFrac = (p.landStyle === 'highlands' ? 0.42 : 0.3) * p.mountains // fraction of land that becomes mountain
    const fFrac = 0.5 * p.forests
    const mThresh = q(landValsM, 1 - mFrac)
    const fThresh = q(landValsF, 1 - fFrac)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (water.get(x, y)) continue
        if (mFrac > 0 && mField[i] >= mThresh) mountain.set(x, y, 1)
        else if (fFrac > 0 && fField[i] >= fThresh) forest.set(x, y, 1)
      }
  }

  // ---- rivers ----
  const river = new Grid(w, h)
  const riverCount = Math.round(p.rivers)
  let springs: [number, number][] = []
  if (riverCount > 0) {
    // springs at high elevation, away from each other
    const cands: [number, number, number][] = []
    for (let y = 2; y < h - 2; y++)
      for (let x = 2; x < (sym ? Math.ceil(w / 2) : w - 2); x++) {
        if (!water.get(x, y)) cands.push([x, y, elev[y * w + x]])
      }
    cands.sort((a, b) => b[2] - a[2])
    const top = cands.slice(0, Math.max(20, Math.floor(cands.length * 0.18)))
    shuffle(top, rng)
    for (const [cx, cy] of top) {
      if (springs.length >= riverCount) break
      if (springs.every(([sx, sy]) => dist2(sx, sy, cx, cy) > (w * h) / 40)) springs.push([cx, cy])
    }
  }
  if (springs.length) {
    // distance-to-water field guarantees rivers reach the sea
    const distW = bfsDistToWater(water)
    for (const [sx, sy] of springs) {
      traceRiver(sx, sy, elev, distW, water, river, w, h, rng)
    }
  }

  // ---- player bases ----
  const half = sym ? Math.ceil(w / 2) : w
  const baseCount = sym ? Math.ceil(p.players / 2) : p.players
  const basePos: [number, number][] = []
  {
    const cands: [number, number][] = []
    for (let y = 3; y < h - 3; y++)
      for (let x = 3; x < half - (sym ? 2 : 3); x++) {
        // need mostly-land neighborhood
        let landN = 0
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) landN += water.get(x + dx, y + dy) ? 0 : 1
        if (landN >= 17 && !water.get(x, y)) cands.push([x, y])
      }
    shuffle(cands, rng)
    // farthest point sampling, also keep away from mirror seam for sym
    for (let k = 0; k < baseCount; k++) {
      let best: [number, number] | null = null
      let bestScore = -1
      for (const c of cands) {
        let dmin = Infinity
        for (const b of basePos) dmin = Math.min(dmin, dist2(b[0], b[1], c[0], c[1]))
        for (const b of basePos.map(bp => mirror(bp[0], bp[1]))) dmin = Math.min(dmin, dist2(b[0], b[1], c[0], c[1]))
        if (sym) dmin = Math.min(dmin, dist2(c[0], c[1], ...mirror(c[0], c[1])) * 0.9)
        const edgeBonus = Math.min(c[0], c[1], w - 1 - c[0], h - 1 - c[1])
        const score = (basePos.length ? dmin : dist2(c[0], c[1], w / 2, h / 2) + edgeBonus * 8) + rng() * 4
        if (score > bestScore) {
          bestScore = score
          best = c
        }
      }
      if (best) basePos.push(best)
    }
  }
  let fullBases: { x: number; y: number; player: number }[] = []
  if (sym) {
    basePos.forEach(([x, y], i) => {
      fullBases.push({ x, y, player: i * 2 + 1 })
      const [mx, my] = mirror(x, y)
      fullBases.push({ x: mx, y: my, player: i * 2 + 2 })
    })
    fullBases = fullBases.filter(b => b.player <= p.players)
    // odd player counts: ensure we still have all players (e.g. 3 players => pair + one center-ish)
    if (fullBases.length < p.players) {
      // place remaining near center seam
      fullBases.push({ x: Math.floor(w / 2), y: Math.floor(h / 4), player: p.players })
    }
  } else {
    fullBases = basePos.map(([x, y], i) => ({ x, y, player: i + 1 }))
  }

  // ---- towns (placed on half map when symmetric, mirrored later) ----
  const townCount = Math.round(p.towns)
  const townPos: [number, number][] = []
  {
    const cands: [number, number][] = []
    for (let y = 2; y < h - 2; y++)
      for (let x = 2; x < half - 1; x++) {
        if (water.get(x, y) || mountain.get(x, y)) continue
        let landN = 0
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) landN += water.get(x + dx, y + dy) ? 0 : 1
        if (landN >= 8) cands.push([x, y])
      }
    shuffle(cands, rng)
    for (const c of cands) {
      if (townPos.length >= townCount) break
      const farFromTowns = townPos.every(t => dist2(t[0], t[1], c[0], c[1]) > (w * h) / 55)
      const farFromBases = fullBases.every(b => dist2(b.x, b.y, c[0], c[1]) > 26)
      if (farFromTowns && farFromBases) townPos.push(c)
    }
  }

  // ---- buildings ----
  const buildings: Building[] = []
  const occupied = new Grid(w, h)
  const reserve = (x: number, y: number) => occupied.set(x, y, 1)
  const free = (x: number, y: number) =>
    x >= 1 && y >= 1 && x < w - 1 && y < h - 1 && !occupied.get(x, y) && !water.get(x, y)

  const stampBase = (bx: number, by: number, player: number) => {
    // terraform a clearing
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const x = bx + dx
        const y = by + dy
        if (x < 0 || y < 0 || x >= w || y >= h) continue
        water.set(x, y, 0)
        river.set(x, y, 0)
        mountain.set(x, y, 0)
        if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) forest.set(x, y, 0)
      }
    buildings.push({ x: bx, y: by, kind: 'hq', owner: player, sprite: T.B_HQ })
    reserve(bx, by)
    const spots = shuffle(
      [
        [bx - 1, by], [bx + 1, by], [bx, by - 1], [bx, by + 1],
        [bx - 1, by - 1], [bx + 1, by - 1], [bx - 1, by + 1], [bx + 1, by + 1],
      ],
      rng,
    )
    const wants: [BuildingKind, number][] = [
      ['factory', T.B_FACTORY],
      ['airbase', T.B_AIRBASE],
      ['city', T.B_CITY],
      ['city', T.B_CITY],
    ]
    for (const [kind, sprite] of wants) {
      const s = spots.find(([x, y]) => free(x, y))
      if (!s) continue
      buildings.push({ x: s[0], y: s[1], kind, owner: player, sprite })
      forest.set(s[0], s[1], 0)
      reserve(s[0], s[1])
    }
  }

  const stampTown = (tx: number, ty: number) => {
    const size = 2 + Math.floor(rng() * 4) // 2..5 buildings
    const spots = shuffle(
      [
        [tx, ty], [tx - 1, ty], [tx + 1, ty], [tx, ty - 1], [tx, ty + 1],
        [tx - 1, ty - 1], [tx + 1, ty - 1], [tx - 1, ty + 1], [tx + 1, ty + 1],
      ],
      rng,
    ).filter(([x, y]) => free(x, y))
    const sceneryPool = [T.B_HOUSE, T.B_TOWERS, T.B_BLOCK, T.B_ANTENNA]
    let placed = 0
    for (const [x, y] of spots) {
      if (placed >= size) break
      const r = rng()
      if (r < 0.52) buildings.push({ x, y, kind: 'city', owner: 0, sprite: T.B_CITY })
      else if (r < 0.62 && placed > 0) buildings.push({ x, y, kind: 'factory', owner: 0, sprite: T.B_FACTORY })
      else if (r < 0.67 && placed > 0) buildings.push({ x, y, kind: 'airbase', owner: 0, sprite: T.B_AIRBASE })
      else buildings.push({ x, y, kind: 'scenery', owner: 0, sprite: pick(sceneryPool, rng) })
      forest.set(x, y, 0)
      mountain.set(x, y, 0)
      reserve(x, y)
      placed++
    }
  }

  for (const b of fullBases) stampBase(b.x, b.y, b.player)
  for (const [tx, ty] of townPos) stampTown(tx, ty)

  // ---- roads ----
  const road = new Grid(w, h)
  {
    const nodes: [number, number][] = [
      ...fullBases.map(b => [b.x, b.y] as [number, number]),
      ...townPos,
      ...(sym ? townPos.map(([x, y]) => mirror(x, y)) : []),
    ]
    // MST (Prim) on manhattan distance
    if (nodes.length > 1) {
      const inTree = new Set<number>([0])
      const edges: [number, number][] = []
      while (inTree.size < nodes.length) {
        let be: [number, number] | null = null
        let bd = Infinity
        for (const a of inTree)
          for (let b = 0; b < nodes.length; b++) {
            if (inTree.has(b)) continue
            const d = Math.abs(nodes[a][0] - nodes[b][0]) + Math.abs(nodes[a][1] - nodes[b][1])
            if (d < bd) {
              bd = d
              be = [a, b]
            }
          }
        if (!be) break
        edges.push(be)
        inTree.add(be[1])
      }
      // extra loop edges by density
      const extra = Math.round(p.roads * nodes.length * 0.75)
      const pairs: [number, number, number][] = []
      for (let a = 0; a < nodes.length; a++)
        for (let b = a + 1; b < nodes.length; b++)
          pairs.push([a, b, Math.abs(nodes[a][0] - nodes[b][0]) + Math.abs(nodes[a][1] - nodes[b][1])])
      pairs.sort((q, r) => q[2] - r[2])
      let added = 0
      for (const [a, b] of pairs) {
        if (added >= extra) break
        if (edges.some(([ea, eb]) => (ea === a && eb === b) || (ea === b && eb === a))) continue
        edges.push([a, b])
        added++
      }
      for (const [a, b] of edges) {
        carveRoad(nodes[a], nodes[b], { w, h, water, river, mountain, forest, road, occupied })
      }
    }
  }

  // ---- battle scars ----
  const hazard = new Grid(w, h)
  const wreck = new Grid(w, h)
  {
    const patches = Math.round(p.scars * 6)
    for (let k = 0; k < patches; k++) {
      const x0 = 2 + Math.floor(rng() * (half - 4))
      const y0 = 2 + Math.floor(rng() * (h - 4))
      if (water.get(x0, y0) || occupied.get(x0, y0)) continue
      const blob = 3 + Math.floor(rng() * 5)
      let cx = x0
      let cy = y0
      let placed = 0
      for (let i = 0; i < blob * 2 && placed < blob; i++) {
        if (!water.get(cx, cy) && !occupied.get(cx, cy) && !road.get(cx, cy) && cx > 0 && cy > 0 && cx < w - 1 && cy < h - 1) {
          hazard.set(cx, cy, 1)
          if (rng() < 0.6) wreck.set(cx, cy, 1)
          forest.set(cx, cy, 0)
          mountain.set(cx, cy, 0)
          placed++
        }
        const [dx, dy] = pick([...N4], rng)
        cx += dx
        cy += dy
      }
    }
    // lone wrecks in the wild
    for (let k = 0; k < p.scars * w * h * 0.004; k++) {
      const x = Math.floor(rng() * half)
      const y = Math.floor(rng() * h)
      if (!water.get(x, y) && !occupied.get(x, y) && !road.get(x, y) && !mountain.get(x, y) && !forest.get(x, y)) wreck.set(x, y, 1)
    }
  }

  // ---- symmetrize masks ----
  if (sym) {
    const copyMirror = (g: Grid, additive = false) => {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const [mx, my] = mirror(x, y)
          if (my * w + mx > y * w + x) {
            if (additive) {
              const v = g.get(x, y) || g.get(mx, my)
              g.set(mx, my, v)
              g.set(x, y, v)
            } else g.set(mx, my, g.get(x, y))
          }
        }
    }
    copyMirror(water, true)
    copyMirror(river, true)
    copyMirror(mountain)
    copyMirror(forest)
    copyMirror(road, true)
    copyMirror(hazard)
    copyMirror(wreck)
    // mirror buildings
    const have = new Set(buildings.map(b => b.y * w + b.x))
    const mirrored: Building[] = []
    for (const b of buildings) {
      const [mx, my] = mirror(b.x, b.y)
      if (have.has(my * w + mx)) continue
      let owner = b.owner
      if (owner > 0) owner = owner % 2 === 1 ? owner + 1 : owner - 1 // pair players 1<->2, 3<->4
      if (owner > p.players) continue
      mirrored.push({ ...b, x: mx, y: my, owner })
      have.add(my * w + mx)
    }
    buildings.push(...mirrored)
    // water may have flooded under mirrored buildings; force land
    for (const b of buildings) {
      water.set(b.x, b.y, 0)
      river.set(b.x, b.y, 0)
    }
  }
  // roads should never sit under buildings
  for (const b of buildings) road.set(b.x, b.y, 0)

  // ---- compose layers / auto-tile ----
  const ground = new Uint16Array(w * h)
  const overlay = new Int16Array(w * h).fill(-1)
  const shadowUnder = new Uint8Array(w * h)
  const terrain = new Uint8Array(w * h)
  const bmap = new Map<number, Building>()
  for (const b of buildings) bmap.set(b.y * w + b.x, b)

  const isWater = (x: number, y: number) => water.get(x, y, water.get(Math.max(0, Math.min(w - 1, x)), Math.max(0, Math.min(h - 1, y)))) === 1
  const isRoad = (x: number, y: number) => road.get(x, y, 0) === 1

  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const decoR = fbm(x / 2.3 + 7, y / 2.3 + 7, seed ^ 0xdec0, 2)
      if (water.get(x, y)) {
        ground[i] = waterTile(x, y, isWater)
        terrain[i] = TER_WATER
        continue
      }
      // grass base with variation
      let g = T.GRASS
      if (decoR > 1 - p.decoration * 0.45) g = T.GRASS_TUFT
      if (decoR > 1 - p.decoration * 0.14) g = T.GRASS_FLOWERS
      ground[i] = g
      terrain[i] = TER_PLAIN

      if (hazard.get(x, y)) {
        ground[i] = T.HAZARD
        terrain[i] = TER_RUIN
      }
      if (road.get(x, y)) {
        const over = water.get(x, y) === 1
        ground[i] = roadTile(x, y, isRoad, isWater)
        terrain[i] = over ? TER_BRIDGE : TER_ROAD
      }
      if (mountain.get(x, y)) {
        overlay[i] = T.MOUNTAIN
        terrain[i] = TER_MOUNTAIN
      } else if (forest.get(x, y)) {
        const dense = fbm(x / 3 + 31, y / 3 + 31, seed ^ 0x7ee, 2) > 0.45
        overlay[i] = dense ? T.TREE_2 : T.TREE_1
        terrain[i] = TER_FOREST
      } else if (wreck.get(x, y)) {
        overlay[i] = T.WRECK
        if (terrain[i] === TER_PLAIN) terrain[i] = TER_RUIN
      }
      const b = bmap.get(i)
      if (b) {
        overlay[i] = -1
        terrain[i] = TER_PROP
        if (ground[i] === T.HAZARD) ground[i] = T.GRASS
      }
    }

  // bridges (roads over water) + their shadows
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!road.get(x, y) || !water.get(x, y)) continue
      const hBridge = isRoad(x - 1, y) || isRoad(x + 1, y)
      const vBridge = isRoad(x, y - 1) || isRoad(x, y + 1)
      ground[i] = hBridge && !vBridge ? T.BRIDGE_H : !hBridge && vBridge ? T.BRIDGE_V : hBridge ? T.BRIDGE_H : T.BRIDGE_V
      terrain[i] = TER_BRIDGE
      if (ground[i] === T.BRIDGE_H && y + 1 < h && water.get(x, y + 1) && !road.get(x, y + 1)) shadowUnder[(y + 1) * w + x] = 1
    }

  const hqs = buildings.filter(b => b.kind === 'hq').map(b => ({ x: b.x, y: b.y, player: b.owner }))
  const factorySpawns = buildings.filter(b => b.kind === 'factory' && b.owner > 0).map(b => ({ x: b.x, y: b.y, player: b.owner }))

  return { w, h, ground, overlay, shadowUnder, terrain, river: new Uint8Array(river.d), buildings, hqs, factorySpawns }
}

// ---------------- water auto-tiling ----------------

function waterTile(x: number, y: number, isWater: (x: number, y: number) => boolean): number {
  const ln = !isWater(x, y - 1)
  const ls = !isWater(x, y + 1)
  const le = !isWater(x + 1, y)
  const lw = !isWater(x - 1, y)
  const lnw = !isWater(x - 1, y - 1)
  const lne = !isWater(x + 1, y - 1)
  const lsw = !isWater(x - 1, y + 1)
  const lse = !isWater(x + 1, y + 1)
  const sides = (ln ? 1 : 0) + (ls ? 1 : 0) + (le ? 1 : 0) + (lw ? 1 : 0)

  if (sides === 0) {
    // inner corners / river mouth
    if (lnw && lne && !lsw && !lse) return T.RIVER_MOUTH_N
    const diag = (lnw ? 1 : 0) + (lne ? 1 : 0) + (lsw ? 1 : 0) + (lse ? 1 : 0)
    if (diag === 1) {
      if (lnw) return T.W_IN_NW
      if (lne) return T.W_IN_NE
      if (lsw) return T.W_IN_SW
      return T.W_IN_SE
    }
    return T.W_OPEN
  }
  if (sides === 1) {
    if (ln) return T.W_N
    if (ls) return T.W_S
    if (le) return T.W_E
    return T.W_W
  }
  if (sides === 2) {
    if (le && lw) return T.RIVER_V
    if (ln && ls) return T.RIVER_H
    // adjacent pair = corner; tight river corner if opposite diagonal is land
    if (ln && lw) return lse ? T.RIVER_SE : T.W_NW
    if (ln && le) return lsw ? T.RIVER_SW : T.W_NE
    if (ls && lw) return lne ? T.RIVER_NE : T.W_SW
    return lnw ? T.RIVER_NW : T.W_SE
  }
  // dead ends / enclosed
  if (!ln || !ls) return T.RIVER_V
  return T.RIVER_H
}

// ---------------- road auto-tiling ----------------

function roadTile(x: number, y: number, isRoad: (x: number, y: number) => boolean, isWater: (x: number, y: number) => boolean): number {
  const n = isRoad(x, y - 1)
  const e = isRoad(x + 1, y)
  const s = isRoad(x, y + 1)
  const wst = isRoad(x - 1, y)
  const m = (n ? 1 : 0) | (e ? 2 : 0) | (s ? 4 : 0) | (wst ? 8 : 0)
  switch (m) {
    case 0: return T.ROAD_ISO
    case 1: return T.ROAD_END_N
    case 2: return T.ROAD_END_E
    case 4: return T.ROAD_END_S
    case 8: return T.ROAD_END_W
    case 1 | 4: return T.ROAD_V
    case 2 | 8: return T.ROAD_H
    case 1 | 2: return T.ROAD_NE
    case 1 | 8: return T.ROAD_NW
    case 4 | 2: return T.ROAD_SE
    case 4 | 8: return T.ROAD_SW
    case 1 | 2 | 4: return T.ROAD_T_E
    case 1 | 8 | 4: return T.ROAD_T_W
    case 2 | 1 | 8: return T.ROAD_T_N
    case 2 | 4 | 8: return T.ROAD_T_S
    default: return T.ROAD_X
  }
}

// ---------------- rivers ----------------

function bfsDistToWater(water: Grid): Float32Array {
  const { w, h } = water
  const dist = new Float32Array(w * h).fill(Infinity)
  const queue: number[] = []
  for (let i = 0; i < w * h; i++)
    if (water.d[i]) {
      dist[i] = 0
      queue.push(i)
    }
  let head = 0
  while (head < queue.length) {
    const c = queue[head++]
    const cx = c % w
    const cy = Math.floor(c / w)
    for (const [dx, dy] of N4) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      const ni = ny * w + nx
      if (dist[ni] === Infinity) {
        dist[ni] = dist[c] + 1
        queue.push(ni)
      }
    }
  }
  return dist
}

function traceRiver(
  sx: number,
  sy: number,
  elev: Float32Array,
  distW: Float32Array,
  water: Grid,
  river: Grid,
  w: number,
  h: number,
  rng: RNG,
) {
  let x = sx
  let y = sy
  const path: [number, number][] = []
  const visited = new Set<number>()
  let lastDir = -1
  for (let steps = 0; steps < (w + h) * 2; steps++) {
    if (water.get(x, y)) break
    path.push([x, y])
    visited.add(y * w + x)
    let bx = -1
    let by = -1
    let be = Infinity
    for (let d = 0; d < 4; d++) {
      const nx2 = x + N4[d][0]
      const ny2 = y + N4[d][1]
      if (nx2 < 0 || ny2 < 0 || nx2 >= w || ny2 >= h) continue
      const k = ny2 * w + nx2
      if (visited.has(k)) continue
      // keep the channel 1 tile wide: avoid touching our own path
      let hug = 0
      for (const [hx, hy] of N4) {
        const kk = (ny2 + hy) * w + (nx2 + hx)
        if (kk !== y * w + x && visited.has(kk)) hug++
      }
      // meander: prefer continuing or gently descending toward water
      const turn = lastDir !== -1 && lastDir !== d ? 0.18 : 0
      const score = distW[k] * 0.55 + elev[k] * 2.2 + rng() * 0.9 + hug * 3 + turn
      if (score < be) {
        be = score
        bx = nx2
        by = ny2
      }
    }
    if (bx === -1) break
    lastDir = bx > x ? 1 : bx < x ? 3 : by > y ? 2 : 0
    x = bx
    y = by
  }
  if (path.length >= 5) {
    for (const [px, py] of path) {
      water.set(px, py, 1)
      river.set(px, py, 1)
    }
  }
}

// ---------------- road carving (A* with turn penalties) ----------------

interface CarveCtx {
  w: number
  h: number
  water: Grid
  river: Grid
  mountain: Grid
  forest: Grid
  road: Grid
  occupied: Grid
}

function carveRoad(a: [number, number], b: [number, number], ctx: CarveCtx) {
  const { w, h } = ctx
  const cellCost = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= w || y >= h) return Infinity
    if (ctx.occupied.get(x, y)) return 140 // skirt buildings
    if (ctx.road.get(x, y)) return 2
    if (ctx.water.get(x, y)) return ctx.river.get(x, y) ? 38 : 62
    if (ctx.mountain.get(x, y)) return 150
    if (ctx.forest.get(x, y)) return 26
    return 11
  }
  // state: x, y, dir (0..3, 4=start)
  const key = (x: number, y: number, d: number) => (y * w + x) * 5 + d
  const dist = new Map<number, number>()
  const prev = new Map<number, number>()
  // binary heap
  const heap: [number, number, number, number, number][] = [] // [f, x, y, dir, g]
  const push = (f: number, x: number, y: number, d: number, g: number) => {
    heap.push([f, x, y, d, g])
    let i = heap.length - 1
    while (i > 0) {
      const p2 = (i - 1) >> 1
      if (heap[p2][0] <= heap[i][0]) break
      ;[heap[p2], heap[i]] = [heap[i], heap[p2]]
      i = p2
    }
  }
  const pop = () => {
    const top = heap[0]
    const last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r
        if (m === i) break
        ;[heap[m], heap[i]] = [heap[i], heap[m]]
        i = m
      }
    }
    return top
  }
  const heur = (x: number, y: number) => (Math.abs(x - b[0]) + Math.abs(y - b[1])) * 3
  push(heur(a[0], a[1]), a[0], a[1], 4, 0)
  dist.set(key(a[0], a[1], 4), 0)
  let goalKey = -1
  while (heap.length) {
    const [, x, y, d, g] = pop()
    const k = key(x, y, d)
    if ((dist.get(k) ?? Infinity) < g) continue
    if (x === b[0] && y === b[1]) {
      goalKey = k
      break
    }
    for (let nd = 0; nd < 4; nd++) {
      const nx = x + N4[nd][0]
      const ny = y + N4[nd][1]
      const c = cellCost(nx, ny)
      if (!isFinite(c)) continue
      const onWater = ctx.water.get(x, y) === 1 || ctx.water.get(nx, ny) === 1
      const turn = d !== 4 && d !== nd ? (onWater ? 120 : 10) : 0
      const ng = g + c + turn
      const nk = key(nx, ny, nd)
      if (ng < (dist.get(nk) ?? Infinity)) {
        dist.set(nk, ng)
        prev.set(nk, k)
        push(ng + heur(nx, ny), nx, ny, nd, ng)
      }
    }
  }
  if (goalKey === -1) return
  let k = goalKey
  while (true) {
    const cell = Math.floor(k / 5)
    const x = cell % w
    const y = Math.floor(cell / w)
    if (!ctx.occupied.get(x, y)) ctx.road.set(x, y, 1)
    const pk = prev.get(k)
    if (pk === undefined) break
    k = pk
  }
}

// ---------------- region cleanup ----------------

function fillSmallRegions(g: Grid, target: number, minSize: number, fillWith: number) {
  const { w, h } = g
  const seen = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (seen[i] || g.d[i] !== target) continue
      // BFS
      const cells: number[] = [i]
      seen[i] = 1
      let head = 0
      let touchesEdge = false
      while (head < cells.length) {
        const c = cells[head++]
        const cx = c % w
        const cy = Math.floor(c / w)
        if (cx === 0 || cy === 0 || cx === w - 1 || cy === h - 1) touchesEdge = true
        for (const [dx, dy] of N4) {
          const nx = cx + dx
          const ny = cy + dy
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
          const ni = ny * w + nx
          if (!seen[ni] && g.d[ni] === target) {
            seen[ni] = 1
            cells.push(ni)
          }
        }
      }
      if (cells.length < minSize && !(target === 1 && touchesEdge)) {
        for (const c of cells) g.d[c] = fillWith
      }
    }
}
