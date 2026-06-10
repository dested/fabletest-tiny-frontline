import * as T from './tiles'
import type { MapData } from './mapgen'

let tilesetPromise: Promise<HTMLImageElement> | null = null
export function loadTileset(): Promise<HTMLImageElement> {
  if (!tilesetPromise) {
    tilesetPromise = new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = reject
      img.src = import.meta.env.BASE_URL + 'tilemap.png'
    })
  }
  return tilesetPromise
}

export interface Camera {
  x: number // world px (16px units) at left edge
  y: number
  zoom: number // screen px per world px
}

export function drawTile(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  tileId: number,
  dx: number,
  dy: number,
  size: number,
) {
  const sx = (tileId % T.SHEET_COLS) * T.TILE
  const sy = Math.floor(tileId / T.SHEET_COLS) * T.TILE
  ctx.drawImage(img, sx, sy, T.TILE, T.TILE, dx, dy, size, size)
}

export function drawTileFlipped(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  tileId: number,
  dx: number,
  dy: number,
  size: number,
) {
  const sx = (tileId % T.SHEET_COLS) * T.TILE
  const sy = Math.floor(tileId / T.SHEET_COLS) * T.TILE
  ctx.save()
  ctx.translate(dx + size, dy)
  ctx.scale(-1, 1)
  ctx.drawImage(img, sx, sy, T.TILE, T.TILE, 0, 0, size, size)
  ctx.restore()
}

// pixel-snapped cell rectangle so adjacent tiles share exact edges (no seams)
export function cellRect(cam: Camera, x: number, y: number): { dx: number; dy: number; w: number; h: number } {
  const dx = Math.floor((x * T.TILE - cam.x) * cam.zoom)
  const dy = Math.floor((y * T.TILE - cam.y) * cam.zoom)
  const dx2 = Math.floor(((x + 1) * T.TILE - cam.x) * cam.zoom)
  const dy2 = Math.floor(((y + 1) * T.TILE - cam.y) * cam.zoom)
  return { dx, dy, w: dx2 - dx, h: dy2 - dy }
}

export function drawTileRect(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  tileId: number,
  r: { dx: number; dy: number; w: number; h: number },
) {
  const sx = (tileId % T.SHEET_COLS) * T.TILE
  const sy = Math.floor(tileId / T.SHEET_COLS) * T.TILE
  ctx.drawImage(img, sx, sy, T.TILE, T.TILE, r.dx, r.dy, r.w, r.h)
}

export function drawMap(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  map: MapData,
  cam: Camera,
  viewW: number,
  viewH: number,
) {
  ctx.imageSmoothingEnabled = false
  const x0 = Math.max(0, Math.floor(cam.x / T.TILE))
  const y0 = Math.max(0, Math.floor(cam.y / T.TILE))
  const x1 = Math.min(map.w - 1, Math.ceil((cam.x + viewW / cam.zoom) / T.TILE))
  const y1 = Math.min(map.h - 1, Math.ceil((cam.y + viewH / cam.zoom) / T.TILE))

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * map.w + x
      const r = cellRect(cam, x, y)
      const g = map.ground[i]
      // bridges/roads/hazard sit on top of a base tile
      if (g === T.BRIDGE_H || g === T.BRIDGE_V) {
        drawTileRect(ctx, img, T.W_OPEN, r)
      } else if (isRoadTile(g) || g === T.HAZARD) {
        drawTileRect(ctx, img, T.GRASS, r)
      }
      drawTileRect(ctx, img, g, r)
      if (map.shadowUnder[i]) drawTileRect(ctx, img, T.BRIDGE_SHADOW, r)
      const o = map.overlay[i]
      if (o >= 0) drawTileRect(ctx, img, o, r)
    }
  }
}

function isRoadTile(g: number): boolean {
  return (
    (g >= 108 && g <= 111) ||
    (g >= 126 && g <= 129) ||
    (g >= 144 && g <= 147) ||
    (g >= 162 && g <= 165) ||
    g === 110 || g === 146
  )
}

export function drawBuildings(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  map: MapData,
  cam: Camera,
  capturing?: Map<number, number>, // cellIndex -> capture progress 0..20 (white flag marker)
) {
  const ts = T.TILE * cam.zoom
  for (const b of map.buildings) {
    const r = cellRect(cam, b.x, b.y)
    drawTileRect(ctx, img, T.buildingTile(b.owner, b.sprite), r)
    if (capturing && capturing.has(b.y * map.w + b.x)) {
      drawTile(ctx, img, T.FLAG_WHITE, r.dx + ts * 0.3, r.dy - ts * 0.35, ts * 0.8)
    }
  }
}

// draw small digit (HP) bottom-right of a unit cell
export function drawDigit(ctx: CanvasRenderingContext2D, img: HTMLImageElement, d: number, dx: number, dy: number, ts: number) {
  drawTile(ctx, img, T.digitTile(d), dx, dy, ts)
}

export function cellAt(cam: Camera, map: MapData, px: number, py: number): { x: number; y: number } | null {
  const x = Math.floor((px / cam.zoom + cam.x) / T.TILE)
  const y = Math.floor((py / cam.zoom + cam.y) / T.TILE)
  if (x < 0 || y < 0 || x >= map.w || y >= map.h) return null
  return { x, y }
}
