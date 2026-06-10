import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MapData, Building } from '../engine/mapgen'
import { TER_WATER } from '../engine/mapgen'
import * as T from '../engine/tiles'
import { loadTileset, drawMap, drawTile, drawTileFlipped, cellRect, drawTileRect, type Camera } from '../engine/render'
import {
  newGame, unitAt, buildingAt, computeReachable, reconstructPath, attackTargets, calcDamage, performAttack,
  canCapture, performCapture, buildableHere, buildUnit, endTurn, displayHp, countProperties, terrainAt, spawnUnit,
  type Game, type Unit, type ReachInfo,
} from '../game/state'
import { UNIT_TYPES, terrainStars, TERRAIN_NAMES, type UnitTypeId } from '../game/units'
import { sfx, setMuted, isMuted } from '../game/sfx'

interface Props {
  map: MapData
  players: number
  onExit: () => void
  onRematch: (fresh?: MapData) => void
}

type Mode = 'idle' | 'selected' | 'menu' | 'targeting' | 'anim'

interface Effect {
  kind: 'flash' | 'boom' | 'text'
  x: number
  y: number
  t0: number
  text?: string
  color?: string
}

interface MovingAnim {
  unit: Unit
  path: [number, number][]
  t0: number
  perTile: number
  onDone: () => void
}

export default function GameView({ map, players, onExit, onRematch }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const gameRef = useRef<Game>(null as unknown as Game)
  if (!gameRef.current) gameRef.current = newGame(map, players)
  const game = gameRef.current

  const camRef = useRef<Camera>({ x: 0, y: 0, zoom: 3 })
  const [, setVersion] = useState(0)
  const bump = useCallback(() => setVersion((v) => v + 1), [])

  // interaction state (refs for canvas handlers, mirrored into React state where UI needs it)
  const modeRef = useRef<Mode>('idle')
  const selRef = useRef<{
    unit: Unit
    from: { x: number; y: number }
    reach: Map<number, ReachInfo>
    path: [number, number][]
    moved: boolean
  } | null>(null)
  const targetsRef = useRef<Unit[]>([])
  const threatRef = useRef<{ unitId: number; cells: Set<number> } | null>(null)
  const hoverRef = useRef<{ x: number; y: number } | null>(null)
  const effectsRef = useRef<Effect[]>([])
  const movingRef = useRef<MovingAnim | null>(null)
  const shakeRef = useRef(0)

  const [menu, setMenu] = useState<{ px: number; py: number; items: { label: string; icon?: string; action: () => void; disabled?: boolean; cost?: number; tile?: number; sub?: string }[] } | null>(null)
  const [hoverInfo, setHoverInfo] = useState<{ terrain: string; stars: number; building?: Building; unit?: Unit } | null>(null)
  const [dmgPreview, setDmgPreview] = useState<{ px: number; py: number; dmg: number; counter: number } | null>(null)
  const [banner, setBanner] = useState<{ key: string; text: string; sub: string; color: string } | null>(null)
  const [muted, setMutedState] = useState(isMuted())

  useEffect(() => {
    loadTileset().then(setImg)
  }, [])

  // fit camera once
  const fitDone = useRef(false)
  useEffect(() => {
    if (fitDone.current) return
    const wrap = wrapRef.current
    if (!wrap) return
    fitDone.current = true
    const vw = wrap.clientWidth
    const vh = wrap.clientHeight
    const fit = Math.min(vw / (map.w * T.TILE), vh / (map.h * T.TILE)) * 0.97
    const zoom = Math.min(4, Math.max(2.4, fit))
    camRef.current = { zoom, x: (map.w * T.TILE - vw / zoom) / 2, y: (map.h * T.TILE - vh / zoom) / 2 }
    // center on current player's HQ
    const hq = map.hqs.find((h) => h.player === game.current)
    if (hq) centerOn(hq.x, hq.y)
    showTurnBanner()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img])

  const clampCam = useCallback(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const cam = camRef.current
    const vw = wrap.clientWidth / cam.zoom
    const vh = wrap.clientHeight / cam.zoom
    const ww = map.w * T.TILE
    const wh = map.h * T.TILE
    const m = T.TILE * 1.5
    cam.x = vw >= ww + m * 2 ? (ww - vw) / 2 : Math.max(-m, Math.min(ww - vw + m, cam.x))
    cam.y = vh >= wh + m * 2 ? (wh - vh) / 2 : Math.max(-m, Math.min(wh - vh + m, cam.y))
  }, [map])

  const centerOn = (cx: number, cy: number) => {
    const wrap = wrapRef.current
    if (!wrap) return
    const cam = camRef.current
    cam.x = cx * T.TILE - wrap.clientWidth / cam.zoom / 2
    cam.y = cy * T.TILE - wrap.clientHeight / cam.zoom / 2
    clampCam()
  }

  const showTurnBanner = () => {
    const g = gameRef.current
    setBanner({
      key: `${g.day}-${g.current}-${Date.now()}`,
      text: `${T.FACTION_NAMES[g.current]} turn`,
      sub: `Day ${g.day}`,
      color: T.FACTION_DARK[g.current],
    })
    sfx.turn()
    setTimeout(() => setBanner(null), 1600)
  }

  // ---------- helpers ----------
  const clearSelection = useCallback(() => {
    modeRef.current = 'idle'
    selRef.current = null
    targetsRef.current = []
    setMenu(null)
    setDmgPreview(null)
  }, [])

  const cancelToIdle = useCallback(
    (revert = true) => {
      const sel = selRef.current
      if (sel && revert && sel.moved) {
        sel.unit.x = sel.from.x
        sel.unit.y = sel.from.y
      }
      clearSelection()
      sfx.cancel()
      bump()
    },
    [bump, clearSelection],
  )

  const finishUnit = useCallback(
    (u: Unit) => {
      u.acted = true
      clearSelection()
      bump()
    },
    [bump, clearSelection],
  )

  const openActionMenu = useCallback(
    (u: Unit) => {
      const g = gameRef.current
      const sel = selRef.current
      if (!sel) return
      modeRef.current = 'menu'
      const cam = camRef.current
      const px = (u.x * T.TILE - cam.x) * cam.zoom + T.TILE * cam.zoom + 8
      const py = (u.y * T.TILE - cam.y) * cam.zoom
      const items: NonNullable<typeof menu>['items'] = []
      const targets = attackTargets(g, u, u.x, u.y, sel.moved)
      if (targets.length) {
        items.push({
          label: 'Attack',
          icon: '⚔️',
          action: () => {
            targetsRef.current = targets
            modeRef.current = 'targeting'
            setMenu(null)
            sfx.select()
          },
        })
      }
      const capB = canCapture(g, u)
      if (capB) {
        items.push({
          label: 'Capture',
          icon: '🏳️',
          action: () => {
            const res = performCapture(g, u)
            setMenu(null)
            if (res) {
              effectsRef.current.push({
                kind: 'text', x: u.x, y: u.y, t0: performance.now(),
                text: res.captured ? 'CAPTURED!' : `${res.progress}/20`,
                color: res.captured ? '#ffe14d' : '#fff',
              })
              if (res.captured) sfx.capture()
              else sfx.captureTick()
              if (res.hqFall) {
                effectsRef.current.push({ kind: 'text', x: u.x, y: u.y - 1, t0: performance.now() + 400, text: `${T.FACTION_NAMES[res.hqFall].toUpperCase()} FALLS!`, color: '#ff6b5e' })
                if (g.winner) sfx.win()
              }
            }
            clearSelection()
            bump()
          },
        })
      }
      items.push({ label: 'Wait', icon: '🕐', action: () => { setMenu(null); finishUnit(u); sfx.select() } })
      items.push({ label: 'Cancel', icon: '✕', action: () => { setMenu(null); cancelToIdle() } })
      setMenu({ px, py, items })
    },
    [bump, cancelToIdle, clearSelection, finishUnit],
  )

  const resolveAttack = useCallback(
    (attacker: Unit, defender: Unit) => {
      const g = gameRef.current
      const now = performance.now()
      const res = performAttack(g, attacker, defender)
      effectsRef.current.push({ kind: 'flash', x: defender.x, y: defender.y, t0: now })
      effectsRef.current.push({ kind: 'text', x: defender.x, y: defender.y, t0: now + 80, text: `-${Math.ceil(res.damage / 10)}`, color: '#ff8d80' })
      sfx.attack()
      shakeRef.current = 6
      if (res.defenderDied) {
        effectsRef.current.push({ kind: 'boom', x: defender.x, y: defender.y, t0: now + 150 })
        sfx.death()
      } else if (res.counterDamage > 0) {
        effectsRef.current.push({ kind: 'flash', x: attacker.x, y: attacker.y, t0: now + 260 })
        effectsRef.current.push({ kind: 'text', x: attacker.x, y: attacker.y, t0: now + 320, text: `-${Math.ceil(res.counterDamage / 10)}`, color: '#ffd180' })
        sfx.counter()
        if (res.attackerDied) {
          effectsRef.current.push({ kind: 'boom', x: attacker.x, y: attacker.y, t0: now + 420 })
          setTimeout(() => sfx.death(), 380)
        }
      }
      if (g.winner) sfx.win()
      clearSelection()
      bump()
    },
    [bump, clearSelection],
  )

  const openBuildMenu = useCallback(
    (b: Building) => {
      const g = gameRef.current
      const cam = camRef.current
      const px = (b.x * T.TILE - cam.x) * cam.zoom + T.TILE * cam.zoom + 8
      const py = (b.y * T.TILE - cam.y) * cam.zoom
      const ids = buildableHere(g, b)
      if (!ids.length) return
      const items = ids.map((id) => {
        const def = UNIT_TYPES[id]
        return {
          label: def.name,
          sub: def.blurb,
          cost: def.cost,
          tile: T.unitTile(g.current, def.sprite),
          disabled: g.players[g.current].funds < def.cost,
          action: () => {
            const u = buildUnit(g, b, id)
            setMenu(null)
            modeRef.current = 'idle'
            if (u) {
              sfx.build()
              effectsRef.current.push({ kind: 'text', x: u.x, y: u.y, t0: performance.now(), text: def.name.toUpperCase(), color: '#9fe2ff' })
            }
            bump()
          },
        }
      })
      items.push({
        label: 'Cancel', sub: '', cost: undefined as unknown as number, tile: undefined as unknown as number, disabled: false,
        action: () => {
          setMenu(null)
          modeRef.current = 'idle'
        },
      })
      modeRef.current = 'menu'
      setMenu({ px, py, items })
      sfx.select()
    },
    [bump],
  )

  // ---------- canvas input ----------
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let downX = 0
    let downY = 0
    let dragging = false
    let moved = false

    const toCell = (e: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect()
      const cam = camRef.current
      const x = Math.floor(((e.clientX - rect.left) / cam.zoom + cam.x) / T.TILE)
      const y = Math.floor(((e.clientY - rect.top) / cam.zoom + cam.y) / T.TILE)
      if (x < 0 || y < 0 || x >= map.w || y >= map.h) return null
      return { x, y }
    }

    const down = (e: PointerEvent) => {
      if (e.button !== 0) return
      dragging = true
      moved = false
      downX = e.clientX
      downY = e.clientY
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {
        /* synthetic events have no active pointer */
      }
    }
    const move = (e: PointerEvent) => {
      const cell = toCell(e)
      hoverRef.current = cell
      updateHoverInfo(cell)
      if (dragging) {
        const dx = e.clientX - downX
        const dy = e.clientY - downY
        if (Math.abs(dx) + Math.abs(dy) > 6) moved = true
        if (moved) {
          const cam = camRef.current
          cam.x -= dx / cam.zoom
          cam.y -= dy / cam.zoom
          clampCam()
          downX = e.clientX
          downY = e.clientY
        }
      }
      // path preview while selected
      const sel = selRef.current
      if (sel && modeRef.current === 'selected' && cell) {
        const idx = cell.y * map.w + cell.x
        const r = sel.reach.get(idx)
        if (r && r.stoppable) sel.path = reconstructPath(gameRef.current, sel.reach, idx)
      }
      // damage preview while targeting
      if (modeRef.current === 'targeting' && cell) {
        const t = targetsRef.current.find((u) => u.x === cell.x && u.y === cell.y)
        const sel2 = selRef.current
        if (t && sel2) {
          const g = gameRef.current
          const dmg = calcDamage(g, sel2.unit, t)
          const counterHp = Math.max(0, t.hp - dmg)
          const dDef = UNIT_TYPES[t.type]
          const dist = Math.abs(sel2.unit.x - t.x) + Math.abs(sel2.unit.y - t.y)
          const counter =
            !dDef.indirect && dist === 1 && counterHp > 0 ? calcDamage(g, t, sel2.unit, counterHp) : 0
          setDmgPreview({ px: e.clientX - canvas.getBoundingClientRect().left, py: e.clientY - canvas.getBoundingClientRect().top, dmg, counter })
        } else setDmgPreview(null)
      }
    }
    const up = (e: PointerEvent) => {
      if (!dragging) return
      dragging = false
      if (moved) return // was a pan
      const cell = toCell(e)
      if (!cell) return
      handleClick(cell)
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const cam = camRef.current
      const rect = canvas.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      const wx = cam.x + mx / cam.zoom
      const wy = cam.y + my / cam.zoom
      const nz = Math.max(1, Math.min(8, cam.zoom * (e.deltaY < 0 ? 1.15 : 0.87)))
      cam.zoom = nz
      cam.x = wx - mx / nz
      cam.y = wy - my / nz
      clampCam()
    }
    const ctxMenu = (e: MouseEvent) => {
      e.preventDefault()
      if (modeRef.current === 'targeting') {
        targetsRef.current = []
        const sel = selRef.current
        if (sel) openActionMenu(sel.unit)
      } else if (modeRef.current !== 'idle') cancelToIdle()
      else if (threatRef.current) {
        threatRef.current = null
      }
    }

    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('wheel', wheel, { passive: false })
    canvas.addEventListener('contextmenu', ctxMenu)
    return () => {
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('wheel', wheel)
      canvas.removeEventListener('contextmenu', ctxMenu)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, map])

  const updateHoverInfo = (cell: { x: number; y: number } | null) => {
    if (!cell) {
      setHoverInfo(null)
      return
    }
    const g = gameRef.current
    const ter = terrainAt(g, cell.x, cell.y)
    const b = buildingAt(g, cell.x, cell.y)
    const u = unitAt(g, cell.x, cell.y)
    setHoverInfo({
      terrain: TERRAIN_NAMES[ter] ?? '?',
      stars: terrainStars(ter, b?.kind === 'hq'),
      building: b,
      unit: u,
    })
  }

  const handleClick = (cell: { x: number; y: number }) => {
    const g = gameRef.current
    if (g.winner) return
    const mode = modeRef.current
    if (mode === 'anim') return
    if (mode === 'menu') {
      setMenu(null)
      cancelToIdle()
      return
    }
    const clicked = unitAt(g, cell.x, cell.y)

    if (mode === 'targeting') {
      const t = targetsRef.current.find((u) => u.x === cell.x && u.y === cell.y)
      const sel = selRef.current
      if (t && sel) {
        setDmgPreview(null)
        resolveAttack(sel.unit, t)
      } else {
        targetsRef.current = []
        if (sel) openActionMenu(sel.unit)
      }
      return
    }

    if (mode === 'selected') {
      const sel = selRef.current!
      const idx = cell.y * map.w + cell.x
      const r = sel.reach.get(idx)
      if (clicked && clicked.id === sel.unit.id) {
        // clicked self: open menu without moving
        sel.path = [[sel.unit.x, sel.unit.y]]
        openActionMenu(sel.unit)
        return
      }
      if (r && r.stoppable && (!clicked || clicked.id === sel.unit.id)) {
        const path = reconstructPath(g, sel.reach, idx)
        sel.path = path
        if (path.length <= 1) {
          openActionMenu(sel.unit)
          return
        }
        modeRef.current = 'anim'
        sel.moved = true
        const anim: MovingAnim = {
          unit: sel.unit,
          path,
          t0: performance.now(),
          perTile: 60,
          onDone: () => {
            const last = path[path.length - 1]
            const prev = path[path.length - 2]
            if (prev && last[0] !== prev[0]) sel.unit.flip = last[0] > prev[0]
            sel.unit.x = last[0]
            sel.unit.y = last[1]
            movingRef.current = null
            openActionMenu(sel.unit)
          },
        }
        movingRef.current = anim
        // rAF normally completes the animation; timer fallback covers throttled frames
        setTimeout(() => {
          if (movingRef.current === anim) anim.onDone()
        }, (path.length - 1) * anim.perTile + 120)
        sfx.moveTick()
        return
      }
      cancelToIdle()
      return
    }

    // idle
    if (clicked) {
      if (clicked.owner === g.current && !clicked.acted) {
        const reach = computeReachable(g, clicked)
        selRef.current = { unit: clicked, from: { x: clicked.x, y: clicked.y }, reach, path: [[clicked.x, clicked.y]], moved: false }
        modeRef.current = 'selected'
        threatRef.current = null
        sfx.select()
        bump()
        return
      }
      // enemy or spent unit: toggle threat display
      if (clicked.owner !== g.current) {
        if (threatRef.current?.unitId === clicked.id) threatRef.current = null
        else {
          const reach = computeReachable(g, clicked)
          const cells = new Set<number>()
          const def = UNIT_TYPES[clicked.type]
          for (const [ci] of reach) {
            const cx = ci % map.w
            const cy = Math.floor(ci / map.w)
            if (def.indirect) {
              // indirect: threat from standstill only
              continue
            }
            for (let rr = def.rangeMin; rr <= def.rangeMax; rr++) {
              for (let dx = -rr; dx <= rr; dx++) {
                const dy = rr - Math.abs(dx)
                for (const sy of dy === 0 ? [0] : [-1, 1]) {
                  const tx = cx + dx
                  const ty = cy + sy * dy
                  if (tx >= 0 && ty >= 0 && tx < map.w && ty < map.h) cells.add(ty * map.w + tx)
                }
              }
            }
          }
          if (def.indirect) {
            for (let r2 = def.rangeMin; r2 <= def.rangeMax; r2++)
              for (let dx = -r2; dx <= r2; dx++) {
                const dy = r2 - Math.abs(dx)
                for (const sy of dy === 0 ? [0] : [-1, 1]) {
                  const tx = clicked.x + dx
                  const ty = clicked.y + sy * dy
                  if (tx >= 0 && ty >= 0 && tx < map.w && ty < map.h) cells.add(ty * map.w + tx)
                }
              }
          }
          threatRef.current = { unitId: clicked.id, cells }
          sfx.select()
        }
        bump()
        return
      }
      sfx.error()
      return
    }
    // building?
    const b = buildingAt(g, cell.x, cell.y)
    if (b && b.owner === g.current && (b.kind === 'factory' || b.kind === 'airbase')) {
      openBuildMenu(b)
      return
    }
    threatRef.current = null
    bump()
  }

  // ---------- render loop ----------
  useEffect(() => {
    if (!img) return
    let raf = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const canvas = canvasRef.current
      const wrap = wrapRef.current
      if (!canvas || !wrap) return
      const dpr = window.devicePixelRatio || 1
      const vw = wrap.clientWidth
      const vh = wrap.clientHeight
      if (canvas.width !== vw * dpr || canvas.height !== vh * dpr) {
        canvas.width = vw * dpr
        canvas.height = vh * dpr
        canvas.style.width = vw + 'px'
        canvas.style.height = vh + 'px'
      }
      const g = gameRef.current
      const now = performance.now()
      const ctx = canvas.getContext('2d')!
      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.imageSmoothingEnabled = false
      ctx.clearRect(0, 0, vw, vh)

      // screen shake
      const cam0 = camRef.current
      let cam = cam0
      if (shakeRef.current > 0.3) {
        shakeRef.current *= 0.86
        cam = { ...cam0, x: cam0.x + (Math.random() - 0.5) * shakeRef.current, y: cam0.y + (Math.random() - 0.5) * shakeRef.current }
      }

      drawMap(ctx, img, g.map, cam, vw, vh)

      // capture flags
      const capturing = new Map<number, number>()
      for (const [ci, st] of g.captures) capturing.set(ci, st.progress)
      // buildings
      for (const b of g.map.buildings) {
        const r = cellRect(cam, b.x, b.y)
        if (r.dx > vw || r.dy > vh || r.dx + r.w < 0 || r.dy + r.h < 0) continue
        drawTileRect(ctx, img, T.buildingTile(b.owner, b.sprite), r)
      }

      const ts = T.TILE * cam.zoom

      // ---- overlays ----
      const sel = selRef.current
      if (sel && modeRef.current === 'selected') {
        ctx.fillStyle = 'rgba(80, 170, 255, 0.35)'
        ctx.strokeStyle = 'rgba(140, 210, 255, 0.5)'
        for (const [ci, r] of sel.reach) {
          if (!r.stoppable && ci !== sel.from.y * map.w + sel.from.x) continue
          const cr = cellRect(cam, ci % map.w, Math.floor(ci / map.w))
          ctx.fillRect(cr.dx, cr.dy, cr.w, cr.h)
        }
      }
      if (modeRef.current === 'targeting') {
        const pulse = 0.35 + 0.18 * Math.sin(now / 150)
        ctx.fillStyle = `rgba(255, 70, 50, ${pulse})`
        for (const t of targetsRef.current) {
          const cr = cellRect(cam, t.x, t.y)
          ctx.fillRect(cr.dx, cr.dy, cr.w, cr.h)
        }
      }
      if (threatRef.current) {
        ctx.fillStyle = 'rgba(255, 60, 40, 0.27)'
        for (const ci of threatRef.current.cells) {
          const cr = cellRect(cam, ci % map.w, Math.floor(ci / map.w))
          ctx.fillRect(cr.dx, cr.dy, cr.w, cr.h)
        }
      }

      // path arrows
      if (sel && modeRef.current === 'selected' && sel.path.length > 1) {
        for (let i = 1; i < sel.path.length; i++) {
          const [px, py] = sel.path[i]
          const [ppx, ppy] = sel.path[i - 1]
          const cr = cellRect(cam, px, py)
          let tile: number
          if (i === sel.path.length - 1) {
            tile = px > ppx ? T.ARROW_E : px < ppx ? T.ARROW_W : py > ppy ? T.ARROW_S : T.ARROW_N
          } else {
            const [nx, ny] = sel.path[i + 1]
            const dIn = px > ppx ? 'E' : px < ppx ? 'W' : py > ppy ? 'S' : 'N' // direction of travel into cell
            const dOut = nx > px ? 'E' : nx < px ? 'W' : ny > py ? 'S' : 'N'
            if (dIn === dOut) tile = dIn === 'E' || dIn === 'W' ? T.ARROW_SHAFT_H : T.ARROW_SHAFT_V
            else {
              // connect the side we came FROM and the side we exit TO
              const sides = new Set<string>()
              sides.add(dIn === 'E' ? 'W' : dIn === 'W' ? 'E' : dIn === 'S' ? 'N' : 'S')
              sides.add(dOut)
              if (sides.has('S') && sides.has('E')) tile = T.ARROW_CURVE_SE
              else if (sides.has('S') && sides.has('W')) tile = T.ARROW_CURVE_SW
              else if (sides.has('N') && sides.has('E')) tile = T.ARROW_CURVE_NE
              else tile = T.ARROW_CURVE_NW
            }
          }
          drawTileRect(ctx, img, tile, cr)
        }
      }

      // ---- units ----
      const moving = movingRef.current
      let movingPos: { x: number; y: number } | null = null
      if (moving) {
        const elapsed = now - moving.t0
        const total = (moving.path.length - 1) * moving.perTile
        const tt = Math.min(1, elapsed / total)
        const fIdx = tt * (moving.path.length - 1)
        const i0 = Math.min(moving.path.length - 2, Math.floor(fIdx))
        const frac = fIdx - i0
        const [ax, ay] = moving.path[i0]
        const [bx, by] = moving.path[i0 + 1]
        movingPos = { x: ax + (bx - ax) * frac, y: ay + (by - ay) * frac }
        if (bx !== ax) moving.unit.flip = bx > ax
        if (elapsed >= total) {
          const done = moving.onDone
          movingRef.current = null
          done()
        }
      }

      const sorted = [...g.units].sort((a, b) => a.y - b.y || (UNIT_TYPES[a.type].mclass === 'air' ? 1 : 0) - (UNIT_TYPES[b.type].mclass === 'air' ? 1 : 0))
      for (const u of sorted) {
        const isMoving = moving && moving.unit.id === u.id && movingPos
        const ux = isMoving ? movingPos!.x : u.x
        const uy = isMoving ? movingPos!.y : u.y
        const dx = Math.floor((ux * T.TILE - cam.x) * cam.zoom)
        const dy = Math.floor((uy * T.TILE - cam.y) * cam.zoom)
        if (dx > vw + ts || dy > vh + ts || dx + ts < -ts || dy + ts < -ts) continue
        const def = UNIT_TYPES[u.type]
        const air = def.mclass === 'air'
        const spent = u.acted && u.owner === g.current && !isMoving
        // air shadow + hover bob
        let lift = 0
        if (air) {
          drawTile(ctx, img, T.SHADOW_DITHER, dx + 2 * cam.zoom, dy + 3 * cam.zoom, ts)
          lift = Math.sin(now / 300 + u.id) * 1.2 * cam.zoom
        }
        if (spent) ctx.globalAlpha = 0.45
        const tile = T.unitTile(u.owner, def.sprite)
        if (u.flip) drawTileFlipped(ctx, img, tile, dx, dy - (air ? 3 * cam.zoom + lift : 0), ts)
        else drawTile(ctx, img, tile, dx, dy - (air ? 3 * cam.zoom + lift : 0), ts)
        ctx.globalAlpha = 1
        // hp digit
        const dhp = displayHp(u)
        if (dhp < 10) {
          drawTile(ctx, img, T.digitTile(dhp), dx + ts * 0.42, dy + ts * 0.4, ts * 0.62)
        }
        // capture icon
        if (g.captures.has(u.y * map.w + u.x) && g.captures.get(u.y * map.w + u.x)!.by === u.owner && !isMoving) {
          drawTile(ctx, img, T.FLAG_WHITE, dx - ts * 0.12, dy - ts * 0.3, ts * 0.6)
        }
      }

      // selected unit brackets
      if (sel && (modeRef.current === 'selected' || modeRef.current === 'menu' || modeRef.current === 'targeting')) {
        const cr = cellRect(cam, sel.unit.x, sel.unit.y)
        const pulse = 1 + 0.08 * Math.sin(now / 180)
        const sz = cr.w * pulse
        drawTile(ctx, img, T.SELECT_BRACKETS, cr.dx + (cr.w - sz) / 2, cr.dy + (cr.h - sz) / 2, sz)
      }

      // hover cursor
      const hov = hoverRef.current
      if (hov && !g.winner) {
        const cr = cellRect(cam, hov.x, hov.y)
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'
        ctx.lineWidth = Math.max(1.5, cam.zoom * 0.7)
        ctx.strokeRect(cr.dx + 1, cr.dy + 1, cr.w - 2, cr.h - 2)
      }

      // ---- effects ----
      const effects = effectsRef.current
      for (let i = effects.length - 1; i >= 0; i--) {
        const e = effects[i]
        const age = now - e.t0
        if (age < 0) continue
        const cr = cellRect(cam, e.x, e.y)
        const cx = cr.dx + cr.w / 2
        const cy = cr.dy + cr.h / 2
        if (e.kind === 'flash') {
          if (age > 200) { effects.splice(i, 1); continue }
          ctx.fillStyle = `rgba(255,255,255,${0.85 * (1 - age / 200)})`
          ctx.fillRect(cr.dx, cr.dy, cr.w, cr.h)
        } else if (e.kind === 'boom') {
          if (age > 450) { effects.splice(i, 1); continue }
          const t = age / 450
          ctx.beginPath()
          ctx.arc(cx, cy, t * cr.w * 0.9, 0, Math.PI * 2)
          ctx.strokeStyle = `rgba(255,${180 - t * 120},60,${1 - t})`
          ctx.lineWidth = cr.w * 0.18 * (1 - t)
          ctx.stroke()
          ctx.beginPath()
          ctx.arc(cx, cy, t * cr.w * 0.5, 0, Math.PI * 2)
          ctx.fillStyle = `rgba(255,230,120,${0.7 * (1 - t)})`
          ctx.fill()
        } else if (e.kind === 'text') {
          if (age > 1100) { effects.splice(i, 1); continue }
          const t = age / 1100
          ctx.font = `800 ${Math.max(11, 7 * cam.zoom)}px 'Avenir Next', sans-serif`
          ctx.textAlign = 'center'
          ctx.lineWidth = 3
          ctx.strokeStyle = 'rgba(0,0,0,0.7)'
          const ty = cy - t * 22 - cr.h * 0.3
          ctx.globalAlpha = 1 - t * t
          ctx.strokeText(e.text!, cx, ty)
          ctx.fillStyle = e.color ?? '#fff'
          ctx.fillText(e.text!, cx, ty)
          ctx.globalAlpha = 1
        }
      }

      ctx.restore()
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [img, map])

  // scripted demo for headless verification (?demo=1)
  useEffect(() => {
    if (!img) return
    if (!new URLSearchParams(location.search).has('demo')) return
    const canvas = canvasRef.current
    if (!canvas) return
    const tap = (x: number, y: number) => {
      const rect = canvas.getBoundingClientRect()
      const cam = camRef.current
      const opts = {
        clientX: rect.left + ((x + 0.5) * T.TILE - cam.x) * cam.zoom,
        clientY: rect.top + ((y + 0.5) * T.TILE - cam.y) * cam.zoom,
        bubbles: true,
        button: 0,
        pointerId: 1,
      }
      canvas.dispatchEvent(new PointerEvent('pointermove', opts))
      canvas.dispatchEvent(new PointerEvent('pointerdown', opts))
      canvas.dispatchEvent(new PointerEvent('pointerup', opts))
    }
    const logEl = document.createElement('div')
    logEl.id = 'demo-log'
    logEl.style.cssText =
      'position:fixed;left:8px;top:60px;z-index:99;background:rgba(0,0,0,0.85);color:#7f7;font:12px monospace;padding:8px;border-radius:6px;white-space:pre'
    document.body.appendChild(logEl)
    const dlog = (s: string) =>
      (logEl.textContent += `${s} | mode=${modeRef.current} popup=${!!document.querySelector('.popup')}\n`)
    const clickItem = (label: string) => {
      const btns = [...document.querySelectorAll('.popup .item')] as HTMLButtonElement[]
      const b = btns.find((el) => el.textContent?.includes(label)) ?? btns[0]
      dlog(`clickItem ${label} found=${!!b}`)
      b?.click()
    }
    const g = gameRef.current
    let planted: Unit | null = null
    const seq: [number, () => void][] = [
      [1200, () => {
        const u = g.units.find((u2) => u2.owner === g.current && u2.type === 'infantry' && !u2.acted)
        dlog(`tap unit ${u?.x},${u?.y}`)
        if (u) tap(u.x, u.y)
      }],
      [1900, () => dlog('after select')],
      [2000, () => {
        const sel = selRef.current
        if (!sel) return
        let best: number | null = null
        let bd = -1
        for (const [ci, r] of sel.reach) {
          if (!r.stoppable) continue
          if (unitAt(g, ci % map.w, Math.floor(ci / map.w))) continue
          if (r.cost > bd) {
            bd = r.cost
            best = ci
          }
        }
        if (best !== null) {
          dlog(`tap dest ${best % map.w},${Math.floor(best / map.w)} cost=${bd}`)
          tap(best % map.w, Math.floor(best / map.w))
        }
      }],
      [3300, () => dlog('before Wait')],
      [3400, () => clickItem('Wait')],
      [4000, () => {
        const f = g.map.buildings.find((b) => b.kind === 'factory' && b.owner === g.current)
        dlog(`tap factory ${f?.x},${f?.y}`)
        if (f) tap(f.x, f.y)
      }],
      [4900, () => dlog('before Tank')],
      [5000, () => clickItem('Tank')],
      [5300, () => {
        // plant an enemy next to our recon to exercise the attack flow
        const r = g.units.find((u) => u.owner === g.current && u.type === 'recon')
        if (!r) return dlog('no recon')
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = r.x + dx
          const ny = r.y + dy
          if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue
          if (unitAt(g, nx, ny)) continue
          if (terrainAt(g, nx, ny) === TER_WATER) continue
          planted = spawnUnit(g, 'infantry', 2, nx, ny, true)
          dlog(`spawned enemy at ${nx},${ny}`)
          break
        }
      }],
      [5450, () => {
        const r = g.units.find((u) => u.owner === g.current && u.type === 'recon')
        if (r) tap(r.x, r.y)
      }],
      [5650, () => {
        const r = g.units.find((u) => u.owner === g.current && u.type === 'recon')
        if (r) tap(r.x, r.y) // click self -> action menu without moving
      }],
      [5900, () => clickItem('Attack')],
      [6100, () => {
        dlog(`tap enemy ${planted?.x},${planted?.y} hp=${planted?.hp}`)
        if (planted) tap(planted.x, planted.y)
      }],
      [6500, () => {
        const alive = planted && g.units.some((u) => u.id === planted!.id)
        dlog(`after attack: enemy=${alive ? `hp ${planted!.hp}` : 'DEAD'} units=${g.units.length}`)
      }],
      [6700, () => {
        dlog(`endturn funds=${g.players[g.current].funds} ready=${g.units.filter((u) => u.owner === g.current && !u.acted).length}`)
        ;(document.querySelector('.endturn') as HTMLButtonElement)?.click()
      }],
    ]
    const timers = seq.map(([d, fn]) => setTimeout(fn, d))
    return () => timers.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img])

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (modeRef.current !== 'idle') cancelToIdle()
        else threatRef.current = null
        setMenu(null)
        bump()
      }
      if (e.key === 'm' || e.key === 'M') {
        setMuted(!isMuted())
        setMutedState(isMuted())
      }
      if ((e.key === 'e' || e.key === 'E' || e.key === 'Enter') && modeRef.current === 'idle' && !gameRef.current.winner) doEndTurn()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const doEndTurn = () => {
    const g = gameRef.current
    clearSelection()
    threatRef.current = null
    endTurn(g)
    bump()
    if (!g.winner) {
      const hq = g.map.hqs.find((h) => h.player === g.current)
      if (hq) centerOn(hq.x, hq.y)
      showTurnBanner()
      sfx.cash()
    }
  }

  const g = game
  const cur = g.players[g.current]
  const unitsLeft = g.units.filter((u) => u.owner === g.current && !u.acted).length

  return (
    <div className="app" style={{ flexDirection: 'column' }}>
      <div className="canvas-wrap" ref={wrapRef} style={{ width: '100%', height: '100%' }}>
        <canvas ref={canvasRef} />

        {/* top HUD */}
        <div className="hud-top">
          <div className="badge">
            <span className="dot" style={{ background: T.FACTION_COLORS[g.current] }} />
            {T.FACTION_NAMES[g.current]}
            <small>Day {g.day}</small>
          </div>
          <div className="badge">
            💰 {cur?.funds ?? 0}
            <small>+{countProperties(g, g.current) * 150}/turn</small>
          </div>
          <div className="badge">
            🪖 {g.units.filter((u) => u.owner === g.current).length}
            <small>{unitsLeft} ready</small>
          </div>
          <div className="spacer" />
          <button className="btn" onClick={() => { setMuted(!isMuted()); setMutedState(isMuted()) }}>
            {muted ? '🔇' : '🔊'}
          </button>
          <button className="btn" onClick={onExit}>🛠 Builder</button>
          <button className="endturn" onClick={doEndTurn} disabled={!!g.winner}>
            END TURN ▶
          </button>
        </div>

        {/* bottom info */}
        {hoverInfo && (
          <div className="hud-bottom">
            <div className="info-card">
              <div className="title">
                {hoverInfo.building
                  ? `${hoverInfo.building.kind === 'hq' ? 'HQ' : hoverInfo.building.kind[0].toUpperCase() + hoverInfo.building.kind.slice(1)}${hoverInfo.building.kind !== 'scenery' ? ` · ${T.FACTION_NAMES[hoverInfo.building.owner]}` : ''}`
                  : hoverInfo.terrain}
              </div>
              <div className="line">
                <span>Defense</span>
                <b>{'★'.repeat(hoverInfo.stars) || '—'}</b>
              </div>
              {hoverInfo.building && hoverInfo.building.kind !== 'scenery' && (
                <div className="line"><span>Income</span><b>$150</b></div>
              )}
            </div>
            {hoverInfo.unit && (
              <div className="info-card">
                <div className="title" style={{ color: T.FACTION_COLORS[hoverInfo.unit.owner] }}>
                  {UNIT_TYPES[hoverInfo.unit.type].name}
                </div>
                <div className="line"><span>HP</span><b>{displayHp(hoverInfo.unit)}/10</b></div>
                <div className="line"><span>Move</span><b>{UNIT_TYPES[hoverInfo.unit.type].move} ({UNIT_TYPES[hoverInfo.unit.type].mclass})</b></div>
                <div className="line">
                  <span>Range</span>
                  <b>{UNIT_TYPES[hoverInfo.unit.type].rangeMin === 1 && UNIT_TYPES[hoverInfo.unit.type].rangeMax === 1 ? 'melee' : `${UNIT_TYPES[hoverInfo.unit.type].rangeMin}–${UNIT_TYPES[hoverInfo.unit.type].rangeMax}`}</b>
                </div>
                <div className="line"><span>{UNIT_TYPES[hoverInfo.unit.type].blurb}</span></div>
              </div>
            )}
          </div>
        )}

        <div className="kbd-hint">click unit → move → act · right-click/Esc cancel · click enemy = threat range · E end turn · M mute</div>

        {/* action / build menu */}
        {menu && (
          <div className="popup" style={{ left: Math.min(menu.px, (wrapRef.current?.clientWidth ?? 800) - 230), top: Math.max(8, Math.min(menu.py, (wrapRef.current?.clientHeight ?? 600) - menu.items.length * 44 - 16)) }}>
            {menu.items.map((it, i) => (
              <button key={i} className="item" disabled={it.disabled} onClick={it.action}>
                {it.tile !== undefined && <SpriteIcon img={img} tile={it.tile} />}
                {it.icon && <span>{it.icon}</span>}
                <span>
                  {it.label}
                  {it.sub ? <span className="sub2"><br />{it.sub}</span> : null}
                </span>
                {it.cost !== undefined && <span className="cost">${it.cost}</span>}
              </button>
            ))}
          </div>
        )}

        {/* damage preview */}
        {dmgPreview && (
          <div className="popup" style={{ left: dmgPreview.px + 18, top: dmgPreview.py - 10, pointerEvents: 'none', padding: '8px 12px' }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#ff8d80' }}>⚔ −{Math.ceil(dmgPreview.dmg / 10)} HP</div>
            {dmgPreview.counter > 0 && (
              <div style={{ fontSize: 12, color: '#ffd180' }}>↩ counter −{Math.ceil(dmgPreview.counter / 10)}</div>
            )}
          </div>
        )}

        {/* turn banner */}
        {banner && (
          <div className="banner" key={banner.key}>
            <div className="inner" style={{ background: `linear-gradient(135deg, ${banner.color}, #14141f)` }}>
              {banner.text}
              <div style={{ fontSize: 16, letterSpacing: 3, opacity: 0.8 }}>{banner.sub}</div>
            </div>
          </div>
        )}

        {/* winner */}
        {!!g.winner && (
          <div className="winner-overlay">
            <div className="big" style={{ color: T.FACTION_COLORS[g.winner] }}>
              {T.FACTION_NAMES[g.winner]} wins!
            </div>
            <div style={{ color: 'var(--dim)' }}>Day {g.day} · {g.units.length} units survived</div>
            <div className="row" style={{ gap: 12 }}>
              <button className="btn primary" onClick={() => { gameRef.current = newGame(map, players); fitDone.current = false; clearSelection(); bump(); showTurnBanner() }}>
                ↻ Rematch (same map)
              </button>
              <button className="btn play" onClick={() => onRematch()}>
                ⚡ New map
              </button>
              <button className="btn" onClick={onExit}>🛠 World Builder</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function SpriteIcon({ img, tile }: { img: HTMLImageElement | null; tile: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c || !img) return
    const ctx = c.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, 32, 32)
    drawTile(ctx, img, tile, 0, 0, 32)
  }, [img, tile])
  return <canvas ref={ref} width={32} height={32} style={{ width: 26, height: 26 }} />
}
