import * as T from '../engine/tiles'

export type MoveClass = 'foot' | 'wheel' | 'tread' | 'air' | 'sea'
export type Armor = 'inf' | 'light' | 'heavy' | 'plane' | 'heli' | 'ship'

export type UnitTypeId =
  | 'infantry'
  | 'bazooka'
  | 'recon'
  | 'artillery'
  | 'tank'
  | 'rockets'
  | 'fighter'
  | 'gunship'
  | 'bomber'
  | 'gunboat'
  | 'battleship'

export interface UnitDef {
  id: UnitTypeId
  name: string
  blurb: string
  sprite: number // offset within faction unit row
  cost: number
  move: number
  mclass: MoveClass
  armor: Armor
  rangeMin: number
  rangeMax: number
  indirect: boolean // cannot move & fire on the same turn, no counterattacks
  canCapture: boolean
  builtAt: 'factory' | 'airbase'
}

export const UNIT_TYPES: Record<UnitTypeId, UnitDef> = {
  infantry: {
    id: 'infantry', name: 'Infantry', blurb: 'Cheap. Captures property.', sprite: T.U_INFANTRY,
    cost: 200, move: 3, mclass: 'foot', armor: 'inf', rangeMin: 1, rangeMax: 1, indirect: false, canCapture: true, builtAt: 'factory',
  },
  bazooka: {
    id: 'bazooka', name: 'Bazooka', blurb: 'Captures. Cracks armor.', sprite: T.U_BAZOOKA,
    cost: 450, move: 2, mclass: 'foot', armor: 'inf', rangeMin: 1, rangeMax: 1, indirect: false, canCapture: true, builtAt: 'factory',
  },
  recon: {
    id: 'recon', name: 'Recon', blurb: 'Fast scout. Shreds infantry.', sprite: T.U_RECON,
    cost: 700, move: 8, mclass: 'wheel', armor: 'light', rangeMin: 1, rangeMax: 1, indirect: false, canCapture: false, builtAt: 'factory',
  },
  artillery: {
    id: 'artillery', name: 'Artillery', blurb: 'Indirect 2-3. Siege from safety.', sprite: T.U_ARTILLERY,
    cost: 1100, move: 5, mclass: 'tread', armor: 'light', rangeMin: 2, rangeMax: 3, indirect: true, canCapture: false, builtAt: 'factory',
  },
  tank: {
    id: 'tank', name: 'Tank', blurb: 'Frontline brawler.', sprite: T.U_TANK,
    cost: 1300, move: 6, mclass: 'tread', armor: 'heavy', rangeMin: 1, rangeMax: 1, indirect: false, canCapture: false, builtAt: 'factory',
  },
  rockets: {
    id: 'rockets', name: 'Rockets', blurb: 'Indirect 3-5. Long-range doom.', sprite: T.U_ROCKETS,
    cost: 2200, move: 4, mclass: 'wheel', armor: 'light', rangeMin: 3, rangeMax: 5, indirect: true, canCapture: false, builtAt: 'factory',
  },
  fighter: {
    id: 'fighter', name: 'Fighter', blurb: 'Owns the sky. Air targets only.', sprite: T.U_JET,
    cost: 1800, move: 9, mclass: 'air', armor: 'plane', rangeMin: 1, rangeMax: 1, indirect: false, canCapture: false, builtAt: 'airbase',
  },
  gunship: {
    id: 'gunship', name: 'Gunship', blurb: 'Flying tank-hunter.', sprite: T.U_GUNSHIP,
    cost: 1700, move: 6, mclass: 'air', armor: 'heli', rangeMin: 1, rangeMax: 1, indirect: false, canCapture: false, builtAt: 'airbase',
  },
  bomber: {
    id: 'bomber', name: 'Bomber', blurb: 'Erases ground forces.', sprite: T.U_BOMBER,
    cost: 2400, move: 7, mclass: 'air', armor: 'plane', rangeMin: 1, rangeMax: 1, indirect: false, canCapture: false, builtAt: 'airbase',
  },
  gunboat: {
    id: 'gunboat', name: 'Gunboat', blurb: 'Patrols seas and rivers.', sprite: T.U_BOAT,
    cost: 1600, move: 6, mclass: 'sea', armor: 'ship', rangeMin: 1, rangeMax: 1, indirect: false, canCapture: false, builtAt: 'factory',
  },
  battleship: {
    id: 'battleship', name: 'Battleship', blurb: 'Indirect 2-4 naval cannon.', sprite: T.U_WARSHIP,
    cost: 2800, move: 5, mclass: 'sea', armor: 'ship', rangeMin: 2, rangeMax: 4, indirect: true, canCapture: false, builtAt: 'factory',
  },
}

export const BUILD_ORDER: UnitTypeId[] = [
  'infantry', 'bazooka', 'recon', 'artillery', 'tank', 'rockets', 'gunboat', 'battleship', 'fighter', 'gunship', 'bomber',
]

// base damage (% of full HP) attacker type -> defender armor; 0 = cannot attack
const DMG: Record<UnitTypeId, Record<Armor, number>> = {
  infantry: { inf: 55, light: 14, heavy: 5, plane: 0, heli: 8, ship: 5 },
  bazooka: { inf: 45, light: 68, heavy: 55, plane: 0, heli: 10, ship: 45 },
  recon: { inf: 70, light: 35, heavy: 8, plane: 0, heli: 12, ship: 8 },
  artillery: { inf: 90, light: 70, heavy: 60, plane: 0, heli: 0, ship: 60 },
  tank: { inf: 75, light: 70, heavy: 55, plane: 0, heli: 12, ship: 45 },
  rockets: { inf: 95, light: 80, heavy: 75, plane: 0, heli: 0, ship: 75 },
  fighter: { inf: 0, light: 0, heavy: 0, plane: 65, heli: 100, ship: 0 },
  gunship: { inf: 75, light: 60, heavy: 55, plane: 0, heli: 65, ship: 55 },
  bomber: { inf: 110, light: 105, heavy: 95, plane: 0, heli: 0, ship: 85 },
  gunboat: { inf: 55, light: 40, heavy: 30, plane: 0, heli: 60, ship: 60 },
  battleship: { inf: 95, light: 85, heavy: 80, plane: 0, heli: 0, ship: 70 },
}

export function baseDamage(att: UnitTypeId, defArmor: Armor): number {
  return DMG[att][defArmor]
}

// movement cost per terrain (Infinity = impassable); river = water cell carved as river
import { TER_PLAIN, TER_FOREST, TER_MOUNTAIN, TER_WATER, TER_ROAD, TER_BRIDGE, TER_RUIN, TER_PROP } from '../engine/mapgen'

export function terrainMoveCost(mclass: MoveClass, ter: number, isRiver: boolean): number {
  if (mclass === 'air') return 1
  if (mclass === 'sea') {
    if (ter === TER_WATER) return 1
    if (ter === TER_BRIDGE) return 1 // sail under the bridge
    return Infinity
  }
  switch (ter) {
    case TER_PLAIN: return mclass === 'wheel' ? 2 : 1
    case TER_FOREST: return mclass === 'foot' ? 1 : mclass === 'wheel' ? 3 : 2
    case TER_MOUNTAIN: return mclass === 'foot' ? 2 : Infinity
    case TER_WATER: return mclass === 'foot' && isRiver ? 2 : Infinity
    case TER_ROAD: return 1
    case TER_BRIDGE: return 1
    case TER_RUIN: return mclass === 'foot' ? 1 : 2
    case TER_PROP: return 1
    default: return Infinity
  }
}

// defense stars per terrain (damage reduction 10% each, scaled by defender hp)
export function terrainStars(ter: number, isHQ = false): number {
  switch (ter) {
    case TER_FOREST: return 2
    case TER_MOUNTAIN: return 4
    case TER_RUIN: return 1
    case TER_PROP: return isHQ ? 4 : 3
    case TER_PLAIN: return 1
    default: return 0
  }
}

export const TERRAIN_NAMES: Record<number, string> = {
  [TER_PLAIN]: 'Plains',
  [TER_FOREST]: 'Forest',
  [TER_MOUNTAIN]: 'Mountain',
  [TER_WATER]: 'Water',
  [TER_ROAD]: 'Road',
  [TER_BRIDGE]: 'Bridge',
  [TER_RUIN]: 'Wasteland',
  [TER_PROP]: 'Property',
}
