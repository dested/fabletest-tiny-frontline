import { useMemo, useState } from 'react'
import { DEFAULT_PARAMS, generateMap, type GenParams, type MapData } from './engine/mapgen'
import WorldBuilder from './ui/WorldBuilder'
import GameView from './ui/GameView'
import { runSelfTests } from './game/selftest'

function SelfTest() {
  const results = useMemo(() => runSelfTests(), [])
  const passed = results.filter((r) => r.pass).length
  return (
    <div style={{ padding: 24, fontFamily: 'monospace', fontSize: 14, color: '#e8e8f0' }}>
      <h2 id="selftest-status" data-pass={passed === results.length}>
        SELFTEST: {passed}/{results.length} passed
      </h2>
      {results.map((r, i) => (
        <div key={i} style={{ color: r.pass ? '#5dbb46' : '#e8564e', margin: '6px 0' }}>
          {r.pass ? 'PASS' : 'FAIL'} — {r.name} {r.detail ? `(${r.detail})` : ''}
        </div>
      ))}
    </div>
  )
}

export default function App() {
  const urlp = useMemo(() => new URLSearchParams(location.search), [])
  if (urlp.get('selftest')) return <SelfTest />
  const [params, setParams] = useState<GenParams>(() => {
    const p = { ...DEFAULT_PARAMS }
    if (urlp.get('seed')) p.seed = urlp.get('seed')!
    if (urlp.get('w')) p.width = +urlp.get('w')!
    if (urlp.get('h')) p.height = +urlp.get('h')!
    if (urlp.get('style')) p.landStyle = urlp.get('style') as GenParams['landStyle']
    if (urlp.get('sym')) p.symmetry = urlp.get('sym') as GenParams['symmetry']
    if (urlp.get('players')) p.players = +urlp.get('players')!
    return p
  })
  const [mode, setMode] = useState<'build' | 'play'>(urlp.get('play') ? 'play' : 'build')
  const [gameId, setGameId] = useState(1)
  const [playMap, setPlayMap] = useState<{ map: MapData; params: GenParams } | null>(() =>
    urlp.get('play') ? { map: generateMap({ ...DEFAULT_PARAMS, ...paramsFromUrl(urlp) }), params: { ...DEFAULT_PARAMS, ...paramsFromUrl(urlp) } } : null,
  )

  if (mode === 'play' && playMap) {
    return (
      <GameView
        key={gameId}
        map={playMap.map}
        players={playMap.params.players}
        onExit={() => setMode('build')}
        onRematch={() => {
          const p = { ...playMap.params, seed: Math.random().toString(36).slice(2, 8) }
          setPlayMap({ map: generateMap(p), params: p })
          setGameId((i) => i + 1)
        }}
      />
    )
  }

  return (
    <WorldBuilder
      params={params}
      setParams={setParams}
      onPlay={(map) => {
        setPlayMap({ map, params })
        setGameId((i) => i + 1)
        setMode('play')
      }}
    />
  )
}

function paramsFromUrl(urlp: URLSearchParams): Partial<GenParams> {
  const p: Partial<GenParams> = {}
  if (urlp.get('seed')) p.seed = urlp.get('seed')!
  if (urlp.get('w')) p.width = +urlp.get('w')!
  if (urlp.get('h')) p.height = +urlp.get('h')!
  if (urlp.get('style')) p.landStyle = urlp.get('style') as GenParams['landStyle']
  if (urlp.get('sym')) p.symmetry = urlp.get('sym') as GenParams['symmetry']
  if (urlp.get('players')) p.players = +urlp.get('players')!
  return p
}
