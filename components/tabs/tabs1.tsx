// =====================================================
// TAB 1 — TIR 2D MULTIJOUEUR (temps réel) — components/tabs/tabs1.tsx
//
// Étape actuelle : des soldats évoluent sur un champ de bataille (murs,
// maisons, abris, trois grands rectangles reliés par des portes).
// Pas encore de tir.
//
// Le serveur est l'unique autorité (voir src/handlers/tabs1.ts côté backend).
// Ce composant n'envoie que des INTENTIONS et affiche l'état reçu :
//   • joystick gauche (moitié gauche de l'écran) : se déplacer
//   • joystick droit  (moitié droite de l'écran) : viser
// Les joysticks sont flottants : ils apparaissent là où le doigt se pose.
// La carte est reçue du serveur à l'entrée : rien n'est codé en dur ici.
// =====================================================

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  GestureResponderEvent,
  LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { API_BASE_URL } from '../../lib/api'
import { getSession, loadSession, setSession } from '../../lib/session'
import type { TabProps } from './types'

// ── Réglages ──────────────────────────────────────────
const COLORS = {
  bg:     '#08080E',
  text:   '#F4EFE6',
  muted:  '#9A94A8',
  line:   'rgba(255,255,255,0.12)',
  red:    '#E5383B',
  orange: '#FF8A00',
  gold:   '#FFD166',
  error:  '#FF6B6B',
}

// Adresse temps réel du serveur : http(s) → ws(s)
const WS_URL = `${API_BASE_URL.replace(/^http/, 'ws')}/ws`

const SMOOTH_MS         = 70      // lissage entre deux états reçus du serveur
const JOY_RADIUS        = 60      // rayon des joysticks (dp)
const JOY_DEADZONE      = 0.08
const INPUT_INTERVAL_MS = 50      // au plus un envoi toutes les 50 ms
const HINT_MS           = 6000
const MINIMAP_WIDTH     = 120

// ── Types (reçus du serveur) ──────────────────────────
type Status = 'connecting' | 'playing' | 'error' | 'closed'

type Rect = { x: number; y: number; w: number; h: number }
type WallKind  = 'border' | 'concrete' | 'brick'
type CoverKind = 'crate' | 'sandbags' | 'barrel' | 'concrete'
type FloorKind = 'field' | 'concrete' | 'wood'

type GameMap = {
  width:  number
  height: number
  zones:  { id: string; name: string; rect: Rect; floor: FloorKind }[]
  walls:  (Rect & { kind: WallKind })[]
  covers: (Rect & { kind: CoverKind })[]
  doors:  (Rect & { id: string })[]
}

// a : orientation du soldat en radians · s : vitesse de 0 à 1
type NetPlayer = { id: number; name: string; x: number; y: number; a: number; s: number }

type Stick = { id: string | null; ox: number; oy: number; vx: number; vy: number }

// ── Renouvellement du token (le token d'accès expire après ~1 h) ──
async function refreshAccessToken(): Promise<boolean> {
  const s = getSession()
  if (!s) return false

  try {
    const res = await fetch(`${API_BASE_URL}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'refresh', refresh_token: s.refresh_token }),
    })
    if (!res.ok) return false

    const json = await res.json()
    if (!json?.session?.access_token) return false

    await setSession(json.session)
    return true
  } catch {
    return false
  }
}

function formatNumber(n: number): string {
  const s = String(Math.max(0, Math.round(n)))
  let out = ''
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ' '
    out += s[i]
  }
  return out
}

// Générateur pseudo-aléatoire à graine : le décor est identique à chaque ouverture
function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── Palette du décor ──────────────────────────────────
const WALL_STYLE: Record<WallKind, { fill: string; edge: string }> = {
  border:   { fill: '#1D2026', edge: '#3B404A' },
  concrete: { fill: '#5B5F67', edge: '#8C919A' },
  brick:    { fill: '#7A4A3A', edge: '#AC735D' },
}

const FLOOR_COLOR: Record<Exclude<FloorKind, 'field'>, string> = {
  concrete: '#33363C',
  wood:     '#44362A',
}

// ── Palette des uniformes ─────────────────────────────
const UNIFORM = {
  me: {
    cloth: '#4C5B32', clothDark: '#37442A', clothLight: '#617446',
    vest: '#2E3A23', helmet: '#566837', helmetDark: '#3C4B27', band: '#FFD166',
  },
  other: {
    cloth: '#8B7A55', clothDark: '#6C5E41', clothLight: '#A39166',
    vest: '#4F4531', helmet: '#7C6B48', helmetDark: '#5A4C32', band: '#E5383B',
  },
}

// ── Décor : sol, bâtiments, murs, abris (ne change jamais) ──
const Arena = memo(function Arena({ map }: { map: GameMap }) {
  // Taches de terrain (herbe, terre) pour casser l'aspect uniforme
  const patches = useMemo(() => {
    const rand = seeded(1789)
    const colors = ['#394829', '#27311C', '#4B5934', '#5A4B33', '#2F3D22']
    return Array.from({ length: 130 }, (_, i) => {
      const w = 70 + rand() * 230
      const h = 45 + rand() * 150
      return {
        key: i,
        left: rand() * (map.width - w),
        top: rand() * (map.height - h),
        w,
        h,
        color: colors[Math.floor(rand() * colors.length)],
        opacity: 0.35 + rand() * 0.3,
      }
    })
  }, [map.width, map.height])

  const floors = map.zones.filter((z) => z.floor !== 'field')

  return (
    <>
      {/* Sol du champ de bataille */}
      <LinearGradient
        colors={['#34412A', '#2B3622', '#303A25']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {patches.map((p) => (
        <View
          key={`p${p.key}`}
          style={{
            position: 'absolute',
            left: p.left,
            top: p.top,
            width: p.w,
            height: p.h,
            borderRadius: p.h / 2,
            backgroundColor: p.color,
            opacity: p.opacity,
          }}
        />
      ))}

      {/* Sols des bâtiments et des maisons */}
      {floors.map((z) => (
        <View
          key={`f${z.id}`}
          style={{
            position: 'absolute',
            left: z.rect.x,
            top: z.rect.y,
            width: z.rect.w,
            height: z.rect.h,
            backgroundColor: FLOOR_COLOR[z.floor as 'concrete' | 'wood'],
          }}
        >
          {z.floor === 'concrete'
            ? [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
                <View
                  key={`t${i}`}
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: (z.rect.h / 10) * i,
                    width: z.rect.w,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: 'rgba(255,255,255,0.05)',
                  }}
                />
              ))
            : [1, 2, 3, 4].map((i) => (
                <View
                  key={`b${i}`}
                  style={{
                    position: 'absolute',
                    left: (z.rect.w / 5) * i,
                    top: 0,
                    height: z.rect.h,
                    borderLeftWidth: StyleSheet.hairlineWidth,
                    borderLeftColor: 'rgba(0,0,0,0.25)',
                  }}
                />
              ))}
        </View>
      ))}

      {/* Seuils des portes */}
      {map.doors.map((d) => {
        const horizontal = d.w > d.h
        return (
          <React.Fragment key={`d${d.id}`}>
            <View
              style={{
                position: 'absolute',
                left: d.x,
                top: d.y,
                width: d.w,
                height: d.h,
                backgroundColor: '#6A5436',
                opacity: 0.75,
              }}
            />
            {/* Montants de la porte */}
            <View
              style={{
                position: 'absolute',
                left: horizontal ? d.x - 4 : d.x - 3,
                top: horizontal ? d.y - 3 : d.y - 4,
                width: horizontal ? 8 : d.w + 6,
                height: horizontal ? d.h + 6 : 8,
                backgroundColor: '#2A2118',
                borderRadius: 2,
              }}
            />
            <View
              style={{
                position: 'absolute',
                left: horizontal ? d.x + d.w - 4 : d.x - 3,
                top: horizontal ? d.y - 3 : d.y + d.h - 4,
                width: horizontal ? 8 : d.w + 6,
                height: horizontal ? d.h + 6 : 8,
                backgroundColor: '#2A2118',
                borderRadius: 2,
              }}
            />
          </React.Fragment>
        )
      })}

      {/* Ombres des murs et des abris */}
      {map.walls.map((w, i) => (
        <View
          key={`sw${i}`}
          style={{
            position: 'absolute',
            left: w.x + 7,
            top: w.y + 9,
            width: w.w,
            height: w.h,
            backgroundColor: 'rgba(0,0,0,0.38)',
          }}
        />
      ))}
      {map.covers.map((c, i) => (
        <View
          key={`sc${i}`}
          style={{
            position: 'absolute',
            left: c.x + 5,
            top: c.y + 6,
            width: c.w,
            height: c.h,
            borderRadius: c.kind === 'barrel' ? c.w / 2 : 4,
            backgroundColor: 'rgba(0,0,0,0.38)',
          }}
        />
      ))}

      {/* Murs */}
      {map.walls.map((w, i) => (
        <View
          key={`w${i}`}
          style={{
            position: 'absolute',
            left: w.x,
            top: w.y,
            width: w.w,
            height: w.h,
            backgroundColor: WALL_STYLE[w.kind].fill,
            borderWidth: 2,
            borderColor: WALL_STYLE[w.kind].edge,
          }}
        />
      ))}

      {/* Abris */}
      {map.covers.map((c, i) => (
        <CoverView key={`c${i}`} cover={c} />
      ))}
    </>
  )
})

function CoverView({ cover }: { cover: Rect & { kind: CoverKind } }) {
  const base = { position: 'absolute' as const, left: cover.x, top: cover.y, width: cover.w, height: cover.h }

  if (cover.kind === 'crate') {
    return (
      <View style={[base, styles.crate]}>
        <View style={styles.crateLineA} />
        <View style={styles.crateLineB} />
      </View>
    )
  }

  if (cover.kind === 'barrel') {
    return (
      <View style={[base, styles.barrel, { borderRadius: cover.w / 2 }]}>
        <View style={[styles.barrelRing, { borderRadius: cover.w / 2 }]} />
      </View>
    )
  }

  if (cover.kind === 'sandbags') {
    const horizontal = cover.w >= cover.h
    return (
      <View style={[base, styles.sandbags]}>
        {[1, 2].map((i) => (
          <View
            key={i}
            style={
              horizontal
                ? { position: 'absolute', left: (cover.w / 3) * i, top: 0, height: cover.h, borderLeftWidth: 1.5, borderLeftColor: 'rgba(60,50,30,0.55)' }
                : { position: 'absolute', top: (cover.h / 3) * i, left: 0, width: cover.w, borderTopWidth: 1.5, borderTopColor: 'rgba(60,50,30,0.55)' }
            }
          />
        ))}
      </View>
    )
  }

  // béton
  return <View style={[base, styles.concreteBlock]} />
}

// ── Un soldat (vu de dessus, regarde vers la droite quand l'angle vaut 0) ──
const SoldierSprite = memo(function SoldierSprite({
  x,
  y,
  angle,
  speed,
  name,
  isMe,
  aiming,
}: {
  x: number
  y: number
  angle: number
  speed: number
  name: string
  isMe: boolean
  aiming: boolean
}) {
  const u = isMe ? UNIFORM.me : UNIFORM.other

  const px  = useSharedValue(x)
  const py  = useSharedValue(y)
  const rot = useSharedValue(angle)
  const bob = useSharedValue(0)
  const unwrapped = useRef(angle)

  useEffect(() => {
    px.value = withTiming(x, { duration: SMOOTH_MS, easing: Easing.linear })
    py.value = withTiming(y, { duration: SMOOTH_MS, easing: Easing.linear })
  }, [x, y, px, py])

  // Rotation par le plus court chemin (pas de tour complet au passage de ±π)
  useEffect(() => {
    let delta = angle - unwrapped.current
    delta = Math.atan2(Math.sin(delta), Math.cos(delta))
    unwrapped.current += delta
    rot.value = withTiming(unwrapped.current, { duration: SMOOTH_MS + 40, easing: Easing.linear })
  }, [angle, rot])

  // Petite oscillation quand le soldat marche
  const moving = speed > 0.1
  useEffect(() => {
    if (moving) {
      bob.value = withRepeat(
        withSequence(
          withTiming(1,  { duration: 220, easing: Easing.inOut(Easing.quad) }),
          withTiming(-1, { duration: 220, easing: Easing.inOut(Easing.quad) })
        ),
        -1,
        false
      )
    } else {
      bob.value = withTiming(0, { duration: 150 })
    }
  }, [moving, bob])

  const positionStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: px.value }, { translateY: py.value }],
  }))

  const bodyStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rot.value}rad` }, { scale: 1 + bob.value * 0.025 }],
  }))

  return (
    <Animated.View style={[styles.spriteRoot, positionStyle]}>
      {/* Ombre au sol */}
      <View style={styles.soldierShadow} />

      {/* Nom (ne tourne pas) */}
      <Text style={[styles.playerName, isMe && styles.playerNameMe]} numberOfLines={1}>
        {name}
      </Text>

      <Animated.View style={bodyStyle}>
        {/* Ligne de visée (uniquement pour moi, quand je vise) */}
        {isMe && aiming ? <View style={styles.aimLine} /> : null}

        {/* Sac à dos */}
        <View style={[styles.part, { left: -21, top: -11, width: 13, height: 22, borderRadius: 5, backgroundColor: u.clothDark, borderWidth: 1, borderColor: u.vest }]} />

        {/* Torse en uniforme camouflé */}
        <View style={[styles.part, { left: -15, top: -20, width: 30, height: 40, borderRadius: 15, backgroundColor: u.cloth }]}>
          <View style={[styles.part, { left: 4, top: 5, width: 11, height: 8, borderRadius: 5, backgroundColor: u.clothLight, opacity: 0.8 }]} />
          <View style={[styles.part, { left: 14, top: 22, width: 12, height: 9, borderRadius: 5, backgroundColor: u.clothDark, opacity: 0.8 }]} />
          <View style={[styles.part, { left: 3, top: 26, width: 8, height: 7, borderRadius: 4, backgroundColor: u.clothLight, opacity: 0.6 }]} />
        </View>

        {/* Gilet tactique */}
        <View style={[styles.part, { left: -9, top: -12, width: 18, height: 24, borderRadius: 6, backgroundColor: u.vest, borderWidth: 1, borderColor: 'rgba(0,0,0,0.35)' }]}>
          <View style={[styles.part, { left: 3, top: 4, width: 4, height: 6, borderRadius: 1, backgroundColor: 'rgba(0,0,0,0.35)' }]} />
          <View style={[styles.part, { left: 3, top: 12, width: 4, height: 6, borderRadius: 1, backgroundColor: 'rgba(0,0,0,0.35)' }]} />
        </View>

        {/* Bras gauche : tend la main vers le garde-main de l'arme */}
        <View style={[styles.part, { left: -3, top: -8, width: 36, height: 9, borderRadius: 4.5, backgroundColor: u.cloth, transform: [{ rotate: '16deg' }] }]} />
        {/* Bras droit : main sur la poignée */}
        <View style={[styles.part, { left: -1, top: 6, width: 14, height: 9, borderRadius: 4.5, backgroundColor: u.cloth, transform: [{ rotate: '-15deg' }] }]} />
        {/* Brassard d'identification */}
        <View style={[styles.part, { left: 2, top: -13, width: 5, height: 9, borderRadius: 1, backgroundColor: u.band, transform: [{ rotate: '16deg' }] }]} />

        {/* Fusil d'assaut */}
        <View style={[styles.part, { left: -5, top: 2, width: 14, height: 9, borderRadius: 2, backgroundColor: '#3A2F26' }]} />
        <View style={[styles.part, { left: 8, top: 3, width: 24, height: 7, borderRadius: 2, backgroundColor: '#23262B' }]} />
        <View style={[styles.part, { left: 19, top: 2, width: 18, height: 9, borderRadius: 2, backgroundColor: '#2E3238' }]} />
        <View style={[styles.part, { left: 36, top: 5, width: 20, height: 3, backgroundColor: '#14161A' }]} />
        <View style={[styles.part, { left: 54, top: 4, width: 4, height: 5, backgroundColor: '#0C0D10' }]} />
        <View style={[styles.part, { left: 14, top: 9, width: 6, height: 10, borderRadius: 1.5, backgroundColor: '#1A1C20', transform: [{ rotate: '10deg' }] }]} />
        <View style={[styles.part, { left: 17, top: 0, width: 7, height: 3, borderRadius: 1, backgroundColor: '#101114' }]} />
        <View style={[styles.part, { left: 12, top: 4, width: 14, height: 1, backgroundColor: 'rgba(255,255,255,0.15)' }]} />

        {/* Mains */}
        <View style={[styles.part, { left: 9, top: 5, width: 8, height: 8, borderRadius: 4, backgroundColor: '#C79F80' }]} />
        <View style={[styles.part, { left: 27, top: 1, width: 8, height: 8, borderRadius: 4, backgroundColor: '#C79F80' }]} />

        {/* Casque */}
        <LinearGradient
          colors={[u.helmet, u.helmetDark]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.part, { left: -12, top: -12, width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderColor: 'rgba(0,0,0,0.4)' }]}
        >
          <View style={[styles.part, { left: 2, top: 10, width: 18, height: 3, backgroundColor: 'rgba(0,0,0,0.3)' }]} />
          <View style={[styles.part, { left: 14, top: 8, width: 5, height: 7, borderRadius: 1.5, backgroundColor: '#15171A' }]} />
          <View style={[styles.part, { left: 4, top: 3, width: 9, height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.16)' }]} />
        </LinearGradient>
      </Animated.View>
    </Animated.View>
  )
})

// ── Joystick flottant (visuel) ────────────────────────
function FloatingStick({
  baseX,
  baseY,
  thumbX,
  thumbY,
  opacity,
  colors,
}: {
  baseX: SharedValue<number>
  baseY: SharedValue<number>
  thumbX: SharedValue<number>
  thumbY: SharedValue<number>
  opacity: SharedValue<number>
  colors: [string, string]
}) {
  const baseStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [
      { translateX: baseX.value - JOY_RADIUS },
      { translateY: baseY.value - JOY_RADIUS },
    ],
  }))

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: thumbX.value }, { translateY: thumbY.value }],
  }))

  return (
    <Animated.View pointerEvents="none" style={[styles.joyBase, baseStyle]}>
      <Animated.View style={[styles.joyThumbWrap, thumbStyle]}>
        <LinearGradient
          colors={colors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.joyThumb}
        />
      </Animated.View>
    </Animated.View>
  )
}

// ── Mini-carte ────────────────────────────────────────
const MiniMap = memo(function MiniMap({
  map,
  players,
  meId,
}: {
  map: GameMap
  players: NetPlayer[]
  meId: number | null
}) {
  const scale = MINIMAP_WIDTH / map.width
  const height = map.height * scale

  const solids = useMemo(
    () => [
      ...map.walls.map((w) => ({ ...w, color: '#9AA0AA' })),
      ...map.covers.map((c) => ({ ...c, color: '#7C705A' })),
    ],
    [map]
  )

  return (
    <View pointerEvents="none" style={[styles.miniMap, { width: MINIMAP_WIDTH, height }]}>
      {map.zones
        .filter((z) => z.floor !== 'field')
        .map((z) => (
          <View
            key={`z${z.id}`}
            style={{
              position: 'absolute',
              left: z.rect.x * scale,
              top: z.rect.y * scale,
              width: z.rect.w * scale,
              height: z.rect.h * scale,
              backgroundColor: 'rgba(255,255,255,0.08)',
            }}
          />
        ))}
      {solids.map((s, i) => (
        <View
          key={`s${i}`}
          style={{
            position: 'absolute',
            left: s.x * scale,
            top: s.y * scale,
            width: Math.max(1, s.w * scale),
            height: Math.max(1, s.h * scale),
            backgroundColor: s.color,
          }}
        />
      ))}
      {players.map((p) => (
        <View
          key={`m${p.id}`}
          style={{
            position: 'absolute',
            left: p.x * scale - 3,
            top: p.y * scale - 3,
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: p.id === meId ? COLORS.gold : COLORS.red,
          }}
        />
      ))}
    </View>
  )
})

// ── Composant ─────────────────────────────────────────
export default function Tabs1({ runId, runName, stakePoints, onClose }: TabProps) {
  const insets = useSafeAreaInsets()

  const [status, setStatus]     = useState<Status>('connecting')
  const [message, setMessage]   = useState<string | null>(null)
  const [map, setMap]           = useState<GameMap | null>(null)
  const [players, setPlayers]   = useState<NetPlayer[]>([])
  const [meId, setMeId]         = useState<number | null>(null)
  const [view, setView]         = useState({ w: 0, h: 0 })
  const [showHint, setShowHint] = useState(false)
  const [aiming, setAiming]     = useState(false)

  const socketRef     = useRef<WebSocket | null>(null)
  const attemptRef    = useRef(0)          // ignore les événements des anciennes connexions
  const refreshedRef  = useRef(false)      // un seul renouvellement de token par tentative
  const lastSentRef   = useRef(0)
  const timerRef      = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cameraInitRef = useRef(false)

  // Les deux joysticks (gauche : déplacement, droite : visée)
  const sticks = useRef<{ move: Stick; aim: Stick }>({
    move: { id: null, ox: 0, oy: 0, vx: 0, vy: 0 },
    aim:  { id: null, ox: 0, oy: 0, vx: 0, vy: 0 },
  })

  // Valeurs animées : caméra et visuels des joysticks
  const camX = useSharedValue(0)
  const camY = useSharedValue(0)

  const moveBaseX = useSharedValue(0)
  const moveBaseY = useSharedValue(0)
  const moveThumbX = useSharedValue(0)
  const moveThumbY = useSharedValue(0)
  const moveOpacity = useSharedValue(0)

  const aimBaseX = useSharedValue(0)
  const aimBaseY = useSharedValue(0)
  const aimThumbX = useSharedValue(0)
  const aimThumbY = useSharedValue(0)
  const aimOpacity = useSharedValue(0)

  // ── Connexion au serveur ────────────────────────────
  const connect = useCallback(async () => {
    const attempt = ++attemptRef.current

    setStatus('connecting')
    setMessage(null)
    setPlayers([])
    setMeId(null)
    setMap(null)
    cameraInitRef.current = false
    socketRef.current?.close()

    const session = await loadSession()
    if (attempt !== attemptRef.current) return

    if (!session) {
      setStatus('error')
      setMessage('Session expirée — reconnecte-toi.')
      return
    }

    const ws = new WebSocket(WS_URL)
    socketRef.current = ws

    ws.onopen = () => {
      if (attempt !== attemptRef.current) return
      ws.send(JSON.stringify({ type: 'join', token: session.access_token, run_id: runId }))
    }

    ws.onmessage = (event) => {
      if (attempt !== attemptRef.current) return

      let msg: any
      try {
        msg = JSON.parse(String(event.data))
      } catch {
        return
      }

      switch (msg?.type) {
        case 'joined':
          refreshedRef.current = false
          setMap(msg.map)
          setMeId(msg.you)
          setPlayers(msg.players)
          setStatus('playing')
          setShowHint(true)
          break

        case 'state':
          setPlayers(msg.players)
          break

        case 'replaced':
          setStatus('closed')
          setMessage('Tu t’es connecté depuis un autre appareil.')
          break

        case 'error':
          // Token expiré : un renouvellement puis une nouvelle tentative
          if (msg.code === 'auth' && !refreshedRef.current) {
            refreshedRef.current = true
            refreshAccessToken().then((ok) => {
              if (attempt !== attemptRef.current) return
              if (ok) {
                connect()
              } else {
                setStatus('error')
                setMessage('Session expirée — reconnecte-toi.')
              }
            })
          } else {
            setStatus('error')
            setMessage(msg.error ?? 'Connexion refusée')
          }
          break
      }
    }

    ws.onerror = () => {
      if (attempt !== attemptRef.current) return
      setStatus((prev) => (prev === 'playing' ? prev : 'error'))
      setMessage((prev) => prev ?? 'Connexion impossible. Vérifie ton réseau.')
    }

    ws.onclose = () => {
      if (attempt !== attemptRef.current) return
      setStatus((prev) => (prev === 'error' || prev === 'closed' ? prev : 'closed'))
      setMessage((prev) => prev ?? 'Connexion perdue.')
    }
  }, [runId])

  useEffect(() => {
    connect()
    return () => {
      attemptRef.current++
      if (timerRef.current) clearTimeout(timerRef.current)
      socketRef.current?.close()
    }
  }, [connect])

  // Le conseil d'utilisation disparaît tout seul
  useEffect(() => {
    if (!showHint) return
    const timer = setTimeout(() => setShowHint(false), HINT_MS)
    return () => clearTimeout(timer)
  }, [showHint])

  // ── Envoi des intentions (déplacement + visée) ──────
  const flush = useCallback(() => {
    const ws = socketRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return

    const { move, aim } = sticks.current
    const r = (n: number) => Math.round(n * 100) / 100

    ws.send(
      JSON.stringify({
        type: 'input',
        dx: r(move.vx),
        dy: r(move.vy),
        ax: r(aim.vx),
        ay: r(aim.vy),
      })
    )
    lastSentRef.current = Date.now()
  }, [])

  // Au plus un envoi toutes les 50 ms ; l'état le plus récent est toujours envoyé
  const pushInput = useCallback(
    (force = false) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      const wait = INPUT_INTERVAL_MS - (Date.now() - lastSentRef.current)
      if (force || wait <= 0) {
        flush()
        return
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        flush()
      }, wait)
    },
    [flush]
  )

  // ── Joysticks flottants (multi-touch, sans dépendance) ──
  const visuals = {
    move: { baseX: moveBaseX, baseY: moveBaseY, thumbX: moveThumbX, thumbY: moveThumbY, opacity: moveOpacity },
    aim:  { baseX: aimBaseX,  baseY: aimBaseY,  thumbX: aimThumbX,  thumbY: aimThumbY,  opacity: aimOpacity },
  }

  const onTouchStart = (e: GestureResponderEvent) => {
    for (const t of e.nativeEvent.changedTouches) {
      // Moitié gauche : déplacement · moitié droite : visée
      const key = t.locationX < view.w / 2 ? 'move' : 'aim'
      const st = sticks.current[key]
      if (st.id !== null) continue

      st.id = String(t.identifier)
      st.ox = t.locationX
      st.oy = t.locationY
      st.vx = 0
      st.vy = 0

      const v = visuals[key]
      v.baseX.value = t.locationX
      v.baseY.value = t.locationY
      v.thumbX.value = 0
      v.thumbY.value = 0
      v.opacity.value = withTiming(1, { duration: 120 })

      if (key === 'aim') setAiming(true)
    }
    setShowHint(false)
  }

  const onTouchMove = (e: GestureResponderEvent) => {
    let changed = false

    for (const key of ['move', 'aim'] as const) {
      const st = sticks.current[key]
      if (st.id === null) continue

      const t = e.nativeEvent.touches.find((tt) => String(tt.identifier) === st.id)
      if (!t) continue

      let dx = t.locationX - st.ox
      let dy = t.locationY - st.oy
      const dist = Math.hypot(dx, dy)
      if (dist > JOY_RADIUS) {
        dx = (dx / dist) * JOY_RADIUS
        dy = (dy / dist) * JOY_RADIUS
      }

      visuals[key].thumbX.value = dx
      visuals[key].thumbY.value = dy

      let vx = dx / JOY_RADIUS
      let vy = dy / JOY_RADIUS
      if (Math.hypot(vx, vy) < JOY_DEADZONE) {
        vx = 0
        vy = 0
      }
      st.vx = vx
      st.vy = vy
      changed = true
    }

    if (changed) pushInput()
  }

  const onTouchEnd = (e: GestureResponderEvent) => {
    let changed = false

    for (const t of e.nativeEvent.changedTouches) {
      const id = String(t.identifier)

      for (const key of ['move', 'aim'] as const) {
        const st = sticks.current[key]
        if (st.id !== id) continue

        st.id = null
        st.vx = 0
        st.vy = 0

        const v = visuals[key]
        v.opacity.value = withTiming(0, { duration: 150 })
        v.thumbX.value = withTiming(0, { duration: 100 })
        v.thumbY.value = withTiming(0, { duration: 100 })

        if (key === 'aim') setAiming(false)
        changed = true
      }
    }

    // Le relâchement est toujours envoyé tout de suite
    if (changed) pushInput(true)
  }

  // ── Caméra : centrée sur le soldat ──────────────────
  const me = useMemo(() => players.find((p) => p.id === meId) ?? null, [players, meId])

  useEffect(() => {
    if (!me || view.w === 0 || view.h === 0) return

    const targetX = view.w / 2 - me.x
    const targetY = view.h / 2 - me.y

    if (!cameraInitRef.current) {
      camX.value = targetX
      camY.value = targetY
      cameraInitRef.current = true
    } else {
      camX.value = withTiming(targetX, { duration: SMOOTH_MS, easing: Easing.linear })
      camY.value = withTiming(targetY, { duration: SMOOTH_MS, easing: Easing.linear })
    }
  }, [me?.x, me?.y, view.w, view.h, camX, camY])

  const worldStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: camX.value }, { translateY: camY.value }],
  }))

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setView({ w: width, h: height })
  }

  const playing = status === 'playing' && map !== null

  return (
    <View style={styles.root} onLayout={onLayout}>
      {/* ── Le champ de bataille ──────────────────── */}
      {playing && map ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.world, { width: map.width, height: map.height }, worldStyle]}
        >
          <Arena map={map} />
          {players.map((p) => (
            <SoldierSprite
              key={p.id}
              x={p.x}
              y={p.y}
              angle={p.a}
              speed={p.s}
              name={p.name}
              isMe={p.id === meId}
              aiming={p.id === meId && aiming}
            />
          ))}
        </Animated.View>
      ) : null}

      {/* ── Atmosphère : bords assombris ──────────── */}
      {playing ? (
        <>
          <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)']} style={styles.vigTop} />
          <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.55)']} style={styles.vigBottom} />
          <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0.45)', 'rgba(0,0,0,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.vigLeft} />
          <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.45)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.vigRight} />
        </>
      ) : null}

      {/* ── Zone tactile (tout l'écran, multi-touch) ── */}
      {playing ? (
        <View
          style={StyleSheet.absoluteFill}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchEnd}
        />
      ) : null}

      {/* ── Joysticks flottants ───────────────────── */}
      {playing ? (
        <>
          <FloatingStick {...visuals.move} colors={[COLORS.orange, COLORS.gold]} />
          <FloatingStick {...visuals.aim} colors={[COLORS.red, COLORS.orange]} />
        </>
      ) : null}

      {/* ── Conseil d'utilisation ─────────────────── */}
      {playing && showHint ? (
        <Animated.View
          entering={FadeIn.duration(300)}
          exiting={FadeOut.duration(300)}
          pointerEvents="none"
          style={styles.hintWrap}
        >
          <Text style={styles.hintText}>Moitié gauche de l’écran : se déplacer</Text>
          <Text style={styles.hintText}>Moitié droite : viser</Text>
        </Animated.View>
      ) : null}

      {/* ── Connexion / erreur ────────────────────── */}
      {!playing ? (
        <View style={styles.overlay}>
          {status === 'connecting' ? (
            <>
              <ActivityIndicator color={COLORS.orange} size="large" />
              <Text style={styles.overlayText}>Connexion à {runName}…</Text>
            </>
          ) : (
            <>
              <Text style={styles.overlayError}>{message ?? 'Connexion perdue.'}</Text>
              <Pressable onPress={connect} style={styles.retry}>
                <Text style={styles.retryText}>Se reconnecter</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}

      {/* ── Barre du haut ─────────────────────────── */}
      <View style={[styles.hud, { top: insets.top + 8 }]} pointerEvents="box-none">
        <Pressable onPress={onClose} style={styles.hudButton}>
          <Text style={styles.hudButtonText}>← Quitter</Text>
        </Pressable>

        {playing ? (
          <View style={styles.hudPill}>
            <Text style={styles.hudPillText}>
              {players.length} joueur{players.length > 1 ? 's' : ''}
              {stakePoints > 0 ? `   ·   ${formatNumber(stakePoints)} pts en jeu` : ''}
            </Text>
          </View>
        ) : null}
      </View>

      {/* ── Mini-carte ────────────────────────────── */}
      {playing && map ? (
        <View style={[styles.miniMapWrap, { top: insets.top + 56 }]} pointerEvents="none">
          <MiniMap map={map} players={players} meId={meId} />
        </View>
      ) : null}
    </View>
  )
}

// ── Styles ────────────────────────────────────────────
const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
    overflow: 'hidden',
  },

  // Monde
  world: {
    position: 'absolute',
    left: 0,
    top: 0,
    overflow: 'hidden',
  },

  // Abris
  crate: {
    backgroundColor: '#7C5B34',
    borderWidth: 2,
    borderColor: '#4C391F',
    borderRadius: 3,
  },
  crateLineA: {
    position: 'absolute',
    left: 6,
    right: 6,
    top: '50%',
    borderTopWidth: 2,
    borderTopColor: 'rgba(0,0,0,0.25)',
  },
  crateLineB: {
    position: 'absolute',
    top: 6,
    bottom: 6,
    left: '50%',
    borderLeftWidth: 2,
    borderLeftColor: 'rgba(0,0,0,0.25)',
  },
  barrel: {
    backgroundColor: '#8B3B2A',
    borderWidth: 2,
    borderColor: '#5A2418',
    alignItems: 'center',
    justifyContent: 'center',
  },
  barrelRing: {
    width: '62%',
    height: '62%',
    borderWidth: 2,
    borderColor: 'rgba(0,0,0,0.3)',
  },
  sandbags: {
    backgroundColor: '#9C8B63',
    borderWidth: 2,
    borderColor: '#6E6041',
    borderRadius: 10,
  },
  concreteBlock: {
    backgroundColor: '#7B7F87',
    borderWidth: 2,
    borderColor: '#A3A8B0',
    borderRadius: 2,
  },

  // Soldats
  spriteRoot: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  },
  part: {
    position: 'absolute',
  },
  soldierShadow: {
    position: 'absolute',
    left: -17,
    top: -11,
    width: 46,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  playerName: {
    position: 'absolute',
    top: -44,
    left: -60,
    width: 120,
    textAlign: 'center',
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  playerNameMe: {
    color: COLORS.gold,
  },
  aimLine: {
    position: 'absolute',
    left: 58,
    top: 5.5,
    width: 150,
    height: 1.5,
    backgroundColor: 'rgba(255,209,102,0.45)',
  },

  // Joysticks flottants
  joyBase: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: JOY_RADIUS * 2,
    height: JOY_RADIUS * 2,
    borderRadius: JOY_RADIUS,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    backgroundColor: 'rgba(255,255,255,0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  joyThumbWrap: {
    width: 56,
    height: 56,
  },
  joyThumb: {
    width: 56,
    height: 56,
    borderRadius: 28,
  },

  // Atmosphère
  vigTop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 140,
  },
  vigBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 140,
  },
  vigLeft: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 70,
  },
  vigRight: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 70,
  },

  // Conseil
  hintWrap: {
    position: 'absolute',
    left: 24,
    right: 24,
    top: '55%',
    alignItems: 'center',
  },
  hintText: {
    color: COLORS.text,
    fontSize: 15,
    lineHeight: 24,
    fontWeight: '700',
    textAlign: 'center',
    opacity: 0.9,
  },

  // Connexion / erreur
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  overlayText: {
    color: COLORS.muted,
    fontSize: 15,
    marginTop: 16,
    textAlign: 'center',
  },
  overlayError: {
    color: COLORS.error,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 20,
  },
  retry: {
    paddingVertical: 12,
    paddingHorizontal: 28,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.orange,
  },
  retryText: {
    color: COLORS.orange,
    fontSize: 15,
    fontWeight: '800',
  },

  // Barre du haut
  hud: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  hudButton: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: 'rgba(8,8,14,0.7)',
  },
  hudButtonText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '700',
  },
  hudPill: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: 'rgba(8,8,14,0.7)',
  },
  hudPillText: {
    color: COLORS.gold,
    fontSize: 12,
    fontWeight: '700',
  },

  // Mini-carte
  miniMapWrap: {
    position: 'absolute',
    right: 16,
  },
  miniMap: {
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: 'rgba(8,8,14,0.72)',
    overflow: 'hidden',
  },
})
