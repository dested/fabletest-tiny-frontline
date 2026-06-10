import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { generateMap, type GenParams, type MapData } from '../engine/mapgen'
import { loadTileset, drawMap, drawBuildings, type Camera } from '../engine/render'
import { TILE } from '../engine/tiles'

interface Props {
  params: GenParams
  setParams: (p: GenParams) => void
  onPlay: (map: MapData) => void
}

const SIZES: Record<string, [number, number]> = {
  'Skirmish 32×20': [32, 20],
  'Standard 44×28': [44, 28],
  'Large 60×38': [60, 38],
  'Epic 80×50': [80, 50],
}

export default function WorldBuilder({ params, setParams, onPlay }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const camRef = useRef<Camera>({ x: 0, y: 0, zoom: 2 })
  const [userMovedCam, setUserMovedCam] = useState(false)

  const map = useMemo(() => generateMap(params), [params])

  useEffect(() => {
    loadTileset().then(setImg)
  }, [])

  const fitCamera = useCallback(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const vw = wrap.clientWidth
    const vh = wrap.clientHeight
    const zoom = Math.max(1, Math.min(vw / (map.w * TILE), vh / (map.h * TILE)) * 0.97)
    camRef.current = {
      zoom,
      x: (map.w * TILE - vw / zoom) / 2,
      y: (map.h * TILE - vh / zoom) / 2,
    }
  }, [map])

  const render = useCallback(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap || !img) return
    const dpr = window.devicePixelRatio || 1
    const vw = wrap.clientWidth
    const vh = wrap.clientHeight
    if (canvas.width !== vw * dpr || canvas.height !== vh * dpr) {
      canvas.width = vw * dpr
      canvas.height = vh * dpr
      canvas.style.width = vw + 'px'
      canvas.style.height = vh + 'px'
    }
    const ctx = canvas.getContext('2d')!
    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, vw, vh)
    const cam = camRef.current
    drawMap(ctx, img, map, cam, vw, vh)
    drawBuildings(ctx, img, map, cam)
    ctx.restore()
  }, [img, map])

  // refit on new map unless user panned
  useEffect(() => {
    if (!userMovedCam) fitCamera()
    render()
  }, [map, img, fitCamera, render, userMovedCam])

  useEffect(() => {
    const onResize = () => {
      if (!userMovedCam) fitCamera()
      render()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [fitCamera, render, userMovedCam])

  // pan & zoom
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let dragging = false
    let lx = 0
    let ly = 0
    const down = (e: PointerEvent) => {
      dragging = true
      lx = e.clientX
      ly = e.clientY
      canvas.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (!dragging) return
      const cam = camRef.current
      cam.x -= (e.clientX - lx) / cam.zoom
      cam.y -= (e.clientY - ly) / cam.zoom
      lx = e.clientX
      ly = e.clientY
      setUserMovedCam(true)
      render()
    }
    const up = () => (dragging = false)
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const cam = camRef.current
      const rect = canvas.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      const wx = cam.x + mx / cam.zoom
      const wy = cam.y + my / cam.zoom
      const nz = Math.max(0.5, Math.min(8, cam.zoom * (e.deltaY < 0 ? 1.15 : 0.87)))
      cam.zoom = nz
      cam.x = wx - mx / nz
      cam.y = wy - my / nz
      setUserMovedCam(true)
      render()
    }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('wheel', wheel, { passive: false })
    return () => {
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('wheel', wheel)
    }
  }, [render])

  const set = <K extends keyof GenParams>(k: K, v: GenParams[K]) => {
    setParams({ ...params, [k]: v })
    setUserMovedCam(false)
  }

  const sizeKey = Object.entries(SIZES).find(([, [w, h]]) => w === params.width && h === params.height)?.[0] ?? 'custom'

  return (
    <div className="app">
      <div className="sidebar">
        <h1>⚑ Tiny Frontline</h1>
        <div className="sub">procedural world builder · turn-based warfare</div>
        <div className="controls">
          <div className="ctl">
            <label>Seed</label>
            <div className="seed-row">
              <input type="text" value={params.seed} onChange={(e) => set('seed', e.target.value)} />
              <button className="btn" title="Random seed" onClick={() => set('seed', Math.random().toString(36).slice(2, 8))}>
                🎲
              </button>
            </div>
          </div>

          <div className="row">
            <div className="ctl">
              <label>Map size</label>
              <select
                value={sizeKey}
                onChange={(e) => {
                  const [w, h] = SIZES[e.target.value]
                  setParams({ ...params, width: w, height: h })
                  setUserMovedCam(false)
                }}
              >
                {sizeKey === 'custom' && <option value="custom">Custom</option>}
                {Object.keys(SIZES).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </div>
            <div className="ctl">
              <label>Players</label>
              <select value={params.players} onChange={(e) => set('players', +e.target.value)}>
                <option value={2}>2 — duel</option>
                <option value={3}>3 — triad</option>
                <option value={4}>4 — chaos</option>
              </select>
            </div>
          </div>

          <div className="row">
            <div className="ctl">
              <label>World shape</label>
              <select value={params.landStyle} onChange={(e) => set('landStyle', e.target.value as GenParams['landStyle'])}>
                <option value="continent">Continent</option>
                <option value="islands">Islands</option>
                <option value="lakes">Lakelands</option>
                <option value="highlands">Highlands</option>
              </select>
            </div>
            <div className="ctl">
              <label>Fairness</label>
              <select value={params.symmetry} onChange={(e) => set('symmetry', e.target.value as GenParams['symmetry'])}>
                <option value="none">Wild (none)</option>
                <option value="mirror">Mirrored</option>
                <option value="rot180">Rotational</option>
              </select>
            </div>
          </div>

          <div className="section-title">Terrain</div>
          <Slider label="Landmass" value={params.landmass} onChange={(v) => set('landmass', v)} />
          <Slider label="Mountains" value={params.mountains} onChange={(v) => set('mountains', v)} />
          <Slider label="Forests" value={params.forests} onChange={(v) => set('forests', v)} />
          <Slider label="Rivers" value={params.rivers} min={0} max={8} step={1} onChange={(v) => set('rivers', v)} fmt={(v) => String(v)} />

          <div className="section-title">Civilization</div>
          <Slider label="Towns" value={params.towns} min={0} max={14} step={1} onChange={(v) => set('towns', v)} fmt={(v) => String(v)} />
          <Slider label="Highways" value={params.roads} onChange={(v) => set('roads', v)} />
          <Slider label="Battle scars" value={params.scars} onChange={(v) => set('scars', v)} />
          <Slider label="Meadow detail" value={params.decoration} onChange={(v) => set('decoration', v)} />

          <button className="btn primary" onClick={() => set('seed', Math.random().toString(36).slice(2, 8))}>
            ⚡ New World
          </button>
          <button className="btn play" onClick={() => onPlay(map)}>
            ▶ Deploy &amp; Play
          </button>
          <div className="hint">
            Drag to pan, scroll to zoom. Every property on the map is real: cities fund your war, factories build armies,
            HQs are the win condition.
          </div>
        </div>
      </div>
      <div className="canvas-wrap" ref={wrapRef}>
        <canvas ref={canvasRef} style={{ cursor: 'grab' }} />
      </div>
    </div>
  )
}

function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  fmt = (v: number) => Math.round(v * 100) + '%',
}: {
  label: string
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  fmt?: (v: number) => string
}) {
  return (
    <div className="ctl">
      <label>
        {label} <b>{fmt(value)}</b>
      </label>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
    </div>
  )
}
