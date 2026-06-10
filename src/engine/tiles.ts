// Tile index constants for Kenney "Tiny Battle" (tilemap_packed.png, 18 cols x 11 rows, 16px).
// Semantics decoded from the pack's Tiled sample map.

export const SHEET_COLS = 18
export const TILE = 16

// ---- Terrain: grass ----
export const GRASS = 0
export const GRASS_TUFT = 1
export const GRASS_FLOWERS = 2

// ---- Water shoreline (shore drawn inside the water tile; flags = which sides are land) ----
export const W_OPEN = 37
export const W_N = 19
export const W_S = 55
export const W_E = 38
export const W_W = 36
export const W_NW = 18
export const W_NE = 20
export const W_SW = 54
export const W_SE = 56
// inner corners: land only at one diagonal
export const W_IN_NW = 90
export const W_IN_NE = 91
export const W_IN_SE = 92
export const W_IN_SW = 93
// river (1-wide channel) pieces
export const RIVER_V = 57 // land E+W
export const RIVER_H = 73 // land N+S
export const RIVER_SE = 3 // water continues South+East (land N+W)
export const RIVER_SW = 4 // water continues South+West (land N+E)
export const RIVER_NE = 21 // water continues North+East (land S+W)
export const RIVER_NW = 22 // water continues North+West (land S+E)
export const RIVER_MOUTH_N = 75 // river enters open water from the north
export const RIVER_MOUTH_NE = 72 // mouth piece, land wedge NE
export const RIVER_MOUTH_NW = 74 // mouth piece, land wedge NW

// ---- Roads (flags = which sides connect) ----
export const ROAD_ISO = 108
export const ROAD_H = 110
export const ROAD_V = 144
export const ROAD_END_N = 162 // opens north
export const ROAD_END_E = 109 // opens east
export const ROAD_END_S = 126 // opens south
export const ROAD_END_W = 111 // opens west
export const ROAD_NE = 163
export const ROAD_NW = 165
export const ROAD_SE = 127
export const ROAD_SW = 129
export const ROAD_T_N = 164 // E+W+N
export const ROAD_T_S = 128 // E+W+S
export const ROAD_T_E = 145 // N+S+E
export const ROAD_T_W = 147 // N+S+W
export const ROAD_X = 146
export const BRIDGE_H = 130
export const BRIDGE_V = 166
export const BRIDGE_SHADOW = 148 // water tile drawn south of a horizontal bridge

// ---- Decor ----
export const MOUNTAIN = 5
export const TREE_1 = 94
export const TREE_2 = 112
export const WRECK = 23 // tank traps / wreckage
export const HAZARD = 79 // yellow-black hazard stripes
export const DEPOT = 25 // neutral fenced depot

// ---- UI ----
export const ARROW_N = 40
export const ARROW_W = 41
export const ARROW_E = 43
export const ARROW_S = 76
export const ARROW_SHAFT_H = 42
export const ARROW_SHAFT_V = 58
export const ARROW_CURVE_SE = 59 // connects South & East
export const ARROW_CURVE_SW = 60
export const ARROW_CURVE_NE = 77
export const ARROW_CURVE_NW = 78
export const SELECT_BRACKETS = 61
export const DIGIT_0 = 180 // 180..189 = digits 0..9
export const QUESTION = 190
export const COIN = 191
export const FUEL = 192
export const LOCK = 193
export const FLAG_WHITE = 194
export const HEART = 195
export const CURSOR_HAND = 196
export const SHADOW_DITHER = 197

// ---- Factions ----
// 0=neutral(gray) 1=green 2=blue 3=red 4=orange
export const FACTION_BUILDING_BASE = [8, 26, 44, 62, 80]
export const FACTION_UNIT_BASE = [95, 113, 131, 149, 167]

// building sprite offsets from FACTION_BUILDING_BASE
export const B_CITY = 0
export const B_HQ = 1
export const B_HOUSE = 2
export const B_TOWERS = 3 // skyscrapers
export const B_FACTORY = 4
export const B_ANTENNA = 5 // comms tower
export const B_AIRBASE = 6 // launch/missile site -> used as airbase
export const B_BLOCK = 7 // small buildings
export const B_FLAG_A = 8
export const B_FLAG_B = 9

// unit sprite offsets from FACTION_UNIT_BASE
export const U_RECON = 0
export const U_APC = 1
export const U_ARTILLERY = 2
export const U_ROCKETS = 3
export const U_TANK = 4
export const U_JET = 5
export const U_GUNSHIP = 6
export const U_BOMBER = 7
export const U_BOAT = 8
export const U_WARSHIP = 9
export const U_SUB = 10
export const U_INFANTRY = 11
export const U_BAZOOKA = 12

export function buildingTile(faction: number, offset: number): number {
  return FACTION_BUILDING_BASE[faction] + offset
}
export function unitTile(faction: number, offset: number): number {
  return FACTION_UNIT_BASE[faction] + offset
}
export function digitTile(d: number): number {
  return DIGIT_0 + Math.max(0, Math.min(9, d))
}

export const FACTION_COLORS = ['#9aa2b1', '#5dbb46', '#3f9cf3', '#e8564e', '#f5a043']
export const FACTION_DARK = ['#5d6573', '#2e7a23', '#1d62b8', '#a82e28', '#b86a1a']
export const FACTION_NAMES = ['Neutral', 'Green', 'Blue', 'Red', 'Orange']
