// =====================================================
// TAB 1 — JEU (rendu Skia) — components/tabs/tabs1Game.tsx
//
// Champ de bataille en temps réel : soldats, tir, cachettes, points.
// Le serveur est l'unique autorité (src/handlers/tabs1.ts) : cet écran
// n'envoie que des INTENTIONS (déplacement, visée, tir) et dessine ce
// que le serveur lui communique. La carte est reçue à l'entrée.
//
// Rendu : Skia (carte, soldats, lumière du tir, ombres, vignette).
// Commandes : tabs1Controls.tsx (joysticks flottants + boutons FEU).
// Ce fichier est chargé par tabs1.tsx (qui prépare Skia sur le web).
// =====================================================

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import {
  BlurMask,
  Canvas,
  Circle,
  Group,
  Line,
  LinearGradient as SkLinearGradient,
  Oval,
  RadialGradient,
  Rect,
  RoundedRect,
  vec,
} from '@shopify/react-native-skia'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { LinearGradient } from 'expo-linear-gradient'
import * as Haptics from 'expo-haptics'
import * as ScreenOrientation from 'expo-screen-orientation'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { API_BASE_URL } from '../../lib/api'
import { getSession, loadSession, setSession } from '../../lib/session'
import Tabs1Controls, { ControlState } from './tabs1Controls'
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
  ok:     '#4ADE80',
  error:  '#FF6B6B',
}

// Adresse temps réel du serveur : http(s) → ws(s)
const WS_URL = `${API_BASE_URL.replace(/^http/, 'ws')}/ws`

const SMOOTH_MS         = 70      // lissage entre deux états reçus du serveur
const INPUT_INTERVAL_MS = 50      // au plus un envoi toutes les 50 ms
const HINT_MS           = 7000
const SLOT_COUNT        = 20     // soldats affichés en même temps
const MINIMAP_WIDTH     = 120

// ── Types (reçus du serveur) ──────────────────────────
type Status = 'connecting' | 'playing' | 'error' | 'closed' | 'ended'

type Rect2 = { x: number; y: number; w: number; h: number }
type WallKind  = 'border' | 'concrete' | 'brick'
type CoverKind = 'crate' | 'sandbags' | 'barrel' | 'concrete'
type FloorKind = 'field' | 'concrete' | 'wood'

type GameMap = {
  width:    number
  height:   number
  zones:    { id: string; name: string; rect: Rect2; floor: FloorKind }[]
  walls:    (Rect2 & { kind: WallKind })[]
  covers:   (Rect2 & { kind: CoverKind })[]
  doors:    (Rect2 & { id: string })[]
  hideouts: Rect2[]
}

// a : orientation (radians) · s : vitesse 0 à 1 · d : 1 si mort
type NetPlayer = { id: number; name: string; x: number; y: number; a: number; s: number; d: number }

type ShotEffectData = {
  id: number
  x1: number; y1: number; x2: number; y2: number
  mine: boolean
  victims: { x: number; y: number }[]
}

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

// Couleur hexadécimale + transparence → rgba()
function hexA(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
}

// ── Palettes ──────────────────────────────────────────
const WALL_STYLE: Record<WallKind, { fill: string; edge: string }> = {
  border:   { fill: '#1D2026', edge: '#3B404A' },
  concrete: { fill: '#5B5F67', edge: '#8C919A' },
  brick:    { fill: '#7A4A3A', edge: '#AC735D' },
}

const FLOOR_COLOR: Record<Exclude<FloorKind, 'field'>, string> = {
  concrete: '#33363C',
  wood:     '#44362A',
}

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

const DEG = Math.PI / 180

// ── Pièce de dessin (rectangle arrondi, avec rotation optionnelle) ──
function Part({
  x, y, w, h, r = 0, color, rotate, stroke, strokeWidth = 1,
}: {
  x: number; y: number; w: number; h: number; r?: number
  color: string; rotate?: number; stroke?: string; strokeWidth?: number
}) {
  const body = (
    <>
      <RoundedRect x={x} y={y} width={w} height={h} r={r} color={color} />
      {stroke ? (
        <RoundedRect x={x} y={y} width={w} height={h} r={r} color={stroke} style="stroke" strokeWidth={strokeWidth} />
      ) : null}
    </>
  )

  if (rotate) {
    return (
      <Group transform={[{ rotate: rotate * DEG }]} origin={vec(x + w / 2, y + h / 2)}>
        {body}
      </Group>
    )
  }
  return body
}

// ── Décor : sol, bâtiments, murs, abris, cachettes (ne change jamais) ──
const MapLayer = memo(function MapLayer({ map }: { map: GameMap }) {
  const patches = useMemo(() => {
    const rand = seeded(1789)
    const colors = ['#394829', '#27311C', '#4B5934', '#5A4B33', '#2F3D22']
    return Array.from({ length: 130 }, (_, i) => {
      const w = 70 + rand() * 230
      const h = 45 + rand() * 150
      return {
        key: i,
        x: rand() * (map.width - w),
        y: rand() * (map.height - h),
        w,
        h,
        color: hexA(colors[Math.floor(rand() * colors.length)], 0.35 + rand() * 0.3),
      }
    })
  }, [map.width, map.height])

  const floors = map.zones.filter((z) => z.floor !== 'field')

  return (
    <Group>
      {/* Sol du champ de bataille */}
      <Rect x={0} y={0} width={map.width} height={map.height}>
        <SkLinearGradient
          start={vec(0, 0)}
          end={vec(map.width, map.height)}
          colors={['#34412A', '#2B3622', '#303A25']}
        />
      </Rect>
      {patches.map((p) => (
        <Oval key={`p${p.key}`} x={p.x} y={p.y} width={p.w} height={p.h} color={p.color} />
      ))}

      {/* Sols des bâtiments et des maisons */}
      {floors.map((z) => (
        <Group key={`f${z.id}`}>
          <Rect
            x={z.rect.x}
            y={z.rect.y}
            width={z.rect.w}
            height={z.rect.h}
            color={FLOOR_COLOR[z.floor as 'concrete' | 'wood']}
          />
          {z.floor === 'concrete'
            ? [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
                <Line
                  key={`t${i}`}
                  p1={vec(z.rect.x, z.rect.y + (z.rect.h / 10) * i)}
                  p2={vec(z.rect.x + z.rect.w, z.rect.y + (z.rect.h / 10) * i)}
                  color="rgba(255,255,255,0.05)"
                  style="stroke"
                  strokeWidth={1}
                />
              ))
            : [1, 2, 3, 4].map((i) => (
                <Line
                  key={`b${i}`}
                  p1={vec(z.rect.x + (z.rect.w / 5) * i, z.rect.y)}
                  p2={vec(z.rect.x + (z.rect.w / 5) * i, z.rect.y + z.rect.h)}
                  color="rgba(0,0,0,0.25)"
                  style="stroke"
                  strokeWidth={1}
                />
              ))}
        </Group>
      ))}

      {/* Cachettes : petites cases noires */}
      {map.hideouts.map((h, i) => (
        <Group key={`h${i}`}>
          <RoundedRect x={h.x} y={h.y} width={h.w} height={h.h} r={12} color="#050507" />
          <RoundedRect
            x={h.x + 6} y={h.y + 6} width={h.w - 12} height={h.h - 12} r={9}
            color="rgba(255,255,255,0.07)" style="stroke" strokeWidth={1.5}
          />
          {[1, 2, 3].map((k) => (
            <Line
              key={k}
              p1={vec(h.x + 10, h.y + (h.h / 4) * k + 10)}
              p2={vec(h.x + (h.w / 4) * k + 10, h.y + 10)}
              color="rgba(255,255,255,0.05)"
              style="stroke"
              strokeWidth={1.5}
            />
          ))}
        </Group>
      ))}

      {/* Seuils et montants des portes */}
      {map.doors.map((d) => {
        const horizontal = d.w > d.h
        return (
          <Group key={`d${d.id}`}>
            <Rect x={d.x} y={d.y} width={d.w} height={d.h} color="rgba(106,84,54,0.75)" />
            <RoundedRect
              x={horizontal ? d.x - 4 : d.x - 3}
              y={horizontal ? d.y - 3 : d.y - 4}
              width={horizontal ? 8 : d.w + 6}
              height={horizontal ? d.h + 6 : 8}
              r={2}
              color="#2A2118"
            />
            <RoundedRect
              x={horizontal ? d.x + d.w - 4 : d.x - 3}
              y={horizontal ? d.y - 3 : d.y + d.h - 4}
              width={horizontal ? 8 : d.w + 6}
              height={horizontal ? d.h + 6 : 8}
              r={2}
              color="#2A2118"
            />
          </Group>
        )
      })}

      {/* Ombres des murs et des abris */}
      {map.walls.map((w, i) => (
        <Rect key={`sw${i}`} x={w.x + 7} y={w.y + 9} width={w.w} height={w.h} color="rgba(0,0,0,0.38)" />
      ))}
      {map.covers.map((c, i) =>
        c.kind === 'barrel' ? (
          <Circle key={`sc${i}`} cx={c.x + c.w / 2 + 5} cy={c.y + c.h / 2 + 6} r={c.w / 2} color="rgba(0,0,0,0.38)" />
        ) : (
          <RoundedRect key={`sc${i}`} x={c.x + 5} y={c.y + 6} width={c.w} height={c.h} r={4} color="rgba(0,0,0,0.38)" />
        )
      )}

      {/* Murs */}
      {map.walls.map((w, i) => (
        <Group key={`w${i}`}>
          <Rect x={w.x} y={w.y} width={w.w} height={w.h} color={WALL_STYLE[w.kind].fill} />
          <Rect
            x={w.x + 1} y={w.y + 1} width={w.w - 2} height={w.h - 2}
            color={WALL_STYLE[w.kind].edge} style="stroke" strokeWidth={2}
          />
        </Group>
      ))}

      {/* Abris */}
      {map.covers.map((c, i) => (
        <CoverShape key={`c${i}`} cover={c} />
      ))}
    </Group>
  )
})

function CoverShape({ cover }: { cover: Rect2 & { kind: CoverKind } }) {
  const { x, y, w, h } = cover

  if (cover.kind === 'crate') {
    return (
      <Group>
        <RoundedRect x={x} y={y} width={w} height={h} r={3} color="#7C5B34" />
        <RoundedRect x={x + 1} y={y + 1} width={w - 2} height={h - 2} r={3} color="#4C391F" style="stroke" strokeWidth={2} />
        <Line p1={vec(x + 6, y + h / 2)} p2={vec(x + w - 6, y + h / 2)} color="rgba(0,0,0,0.25)" style="stroke" strokeWidth={2} />
        <Line p1={vec(x + w / 2, y + 6)} p2={vec(x + w / 2, y + h - 6)} color="rgba(0,0,0,0.25)" style="stroke" strokeWidth={2} />
      </Group>
    )
  }

  if (cover.kind === 'barrel') {
    const cx = x + w / 2
    const cy = y + h / 2
    return (
      <Group>
        <Circle cx={cx} cy={cy} r={w / 2} color="#8B3B2A" />
        <Circle cx={cx} cy={cy} r={w / 2 - 1} color="#5A2418" style="stroke" strokeWidth={2} />
        <Circle cx={cx} cy={cy} r={w * 0.3} color="rgba(0,0,0,0.3)" style="stroke" strokeWidth={2} />
      </Group>
    )
  }

  if (cover.kind === 'sandbags') {
    const horizontal = w >= h
    return (
      <Group>
        <RoundedRect x={x} y={y} width={w} height={h} r={10} color="#9C8B63" />
        <RoundedRect x={x + 1} y={y + 1} width={w - 2} height={h - 2} r={10} color="#6E6041" style="stroke" strokeWidth={2} />
        {[1, 2].map((i) =>
          horizontal ? (
            <Line key={i} p1={vec(x + (w / 3) * i, y + 2)} p2={vec(x + (w / 3) * i, y + h - 2)} color="rgba(60,50,30,0.55)" style="stroke" strokeWidth={1.5} />
          ) : (
            <Line key={i} p1={vec(x + 2, y + (h / 3) * i)} p2={vec(x + w - 2, y + (h / 3) * i)} color="rgba(60,50,30,0.55)" style="stroke" strokeWidth={1.5} />
          )
        )}
      </Group>
    )
  }

  // béton
  return (
    <Group>
      <RoundedRect x={x} y={y} width={w} height={h} r={2} color="#7B7F87" />
      <RoundedRect x={x + 1} y={y + 1} width={w - 2} height={h - 2} r={2} color="#A3A8B0" style="stroke" strokeWidth={2} />
    </Group>
  )
}

// ── Un soldat (vu de dessus, regarde vers la droite quand l'angle vaut 0) ──
const SoldierSlot = memo(function SoldierSlot({
  player,
  isMe,
  hiddenSelf,
}: {
  player: NetPlayer | null
  isMe: boolean
  hiddenSelf: boolean
}) {
  const u = isMe ? UNIFORM.me : UNIFORM.other

  const px    = useSharedValue(0)
  const py    = useSharedValue(0)
  const rot   = useSharedValue(0)
  const alpha = useSharedValue(0)
  const bob   = useSharedValue(0)

  const lastId    = useRef<number | null>(null)
  const unwrapped = useRef(0)

  const id   = player?.id ?? null
  const x    = player?.x ?? 0
  const y    = player?.y ?? 0
  const a    = player?.a ?? 0
  const dead = player?.d === 1
  const moving = (player?.s ?? 0) > 0.1

  useEffect(() => {
    if (id === null) {
      alpha.value = 0
      lastId.current = null
      return
    }

    // Nouveau joueur dans cet emplacement : pas d'animation de déplacement
    if (lastId.current !== id) {
      lastId.current = id
      px.value = x
      py.value = y
      unwrapped.current = a
      rot.value = a
    } else {
      px.value = withTiming(x, { duration: SMOOTH_MS, easing: Easing.linear })
      py.value = withTiming(y, { duration: SMOOTH_MS, easing: Easing.linear })

      // Rotation par le plus court chemin (pas de tour complet au passage de ±π)
      let delta = a - unwrapped.current
      delta = Math.atan2(Math.sin(delta), Math.cos(delta))
      unwrapped.current += delta
      rot.value = withTiming(unwrapped.current, { duration: SMOOTH_MS + 40, easing: Easing.linear })
    }

    // Mort : fondu lent · caché (moi seul me vois) : à moitié transparent
    alpha.value = withTiming(dead ? 0 : hiddenSelf ? 0.5 : 1, { duration: dead ? 1300 : 120 })
  }, [id, x, y, a, dead, hiddenSelf, px, py, rot, alpha])

  useEffect(() => {
    if (moving && !dead) {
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
  }, [moving, dead, bob])

  const shadowTransform = useDerivedValue(() => [
    { translateX: px.value + 5 },
    { translateY: py.value + 7 },
  ])

  const bodyTransform = useDerivedValue(() => [
    { translateX: px.value },
    { translateY: py.value },
    { rotate: rot.value },
    { scale: 1 + bob.value * 0.025 },
  ])

  return (
    <Group opacity={alpha}>
      {/* Ombre au sol */}
      <Group transform={shadowTransform}>
        <Oval x={-22} y={-18} width={46} height={40} color="rgba(0,0,0,0.38)">
          <BlurMask blur={4} style="normal" />
        </Oval>
      </Group>

      <Group transform={bodyTransform}>
        {/* Sac à dos */}
        <Part x={-21} y={-11} w={13} h={22} r={5} color={u.clothDark} stroke={u.vest} />

        {/* Torse en uniforme camouflé */}
        <Part x={-15} y={-20} w={30} h={40} r={15} color={u.cloth} />
        <Part x={-11} y={-15} w={11} h={8} r={5} color={hexA(u.clothLight, 0.8)} />
        <Part x={-1} y={2} w={12} h={9} r={5} color={hexA(u.clothDark, 0.8)} />
        <Part x={-12} y={6} w={8} h={7} r={4} color={hexA(u.clothLight, 0.6)} />

        {/* Gilet tactique */}
        <Part x={-9} y={-12} w={18} h={24} r={6} color={u.vest} stroke="rgba(0,0,0,0.35)" />
        <Part x={-6} y={-8} w={4} h={6} r={1} color="rgba(0,0,0,0.35)" />
        <Part x={-6} y={0} w={4} h={6} r={1} color="rgba(0,0,0,0.35)" />

        {/* Bras gauche : tend la main vers le garde-main de l'arme */}
        <Part x={-3} y={-8} w={36} h={9} r={4.5} color={u.cloth} rotate={16} />
        {/* Bras droit : main sur la poignée */}
        <Part x={-1} y={6} w={14} h={9} r={4.5} color={u.cloth} rotate={-15} />
        {/* Brassard d'identification */}
        <Part x={2} y={-13} w={5} h={9} r={1} color={u.band} rotate={16} />

        {/* Fusil d'assaut */}
        <Part x={-5} y={2} w={14} h={9} r={2} color="#3A2F26" />
        <Part x={8} y={3} w={24} h={7} r={2} color="#23262B" />
        <Part x={19} y={2} w={18} h={9} r={2} color="#2E3238" />
        <Part x={36} y={5} w={20} h={3} color="#14161A" />
        <Part x={54} y={4} w={4} h={5} color="#0C0D10" />
        <Part x={14} y={9} w={6} h={10} r={1.5} color="#1A1C20" rotate={10} />
        <Part x={17} y={0} w={7} h={3} r={1} color="#101114" />
        <Part x={12} y={4} w={14} h={1} color="rgba(255,255,255,0.15)" />

        {/* Mains */}
        <Circle cx={13} cy={9} r={4} color="#C79F80" />
        <Circle cx={31} cy={5} r={4} color="#C79F80" />

        {/* Casque */}
        <Circle cx={0} cy={0} r={12}>
          <SkLinearGradient start={vec(-12, -12)} end={vec(12, 12)} colors={[u.helmet, u.helmetDark]} />
        </Circle>
        <Circle cx={0} cy={0} r={11.25} color="rgba(0,0,0,0.4)" style="stroke" strokeWidth={1.5} />
        <Part x={-10} y={-2} w={20} h={3} color="rgba(0,0,0,0.3)" />
        <Part x={4} y={-4} w={5} h={7} r={1.5} color="#15171A" />
        <Circle cx={-3} cy={-5} r={4} color="rgba(255,255,255,0.16)" />
      </Group>
    </Group>
  )
})

// Nom du joueur (texte natif, posé au-dessus du soldat)
const NameTag = memo(function NameTag({
  player,
  isMe,
  hiddenSelf,
}: {
  player: NetPlayer | null
  isMe: boolean
  hiddenSelf: boolean
}) {
  const px = useSharedValue(0)
  const py = useSharedValue(0)
  const lastId = useRef<number | null>(null)

  const id = player?.id ?? null
  const x  = player?.x ?? 0
  const y  = player?.y ?? 0

  useEffect(() => {
    if (id === null) {
      lastId.current = null
      return
    }
    if (lastId.current !== id) {
      lastId.current = id
      px.value = x
      py.value = y
    } else {
      px.value = withTiming(x, { duration: SMOOTH_MS, easing: Easing.linear })
      py.value = withTiming(y, { duration: SMOOTH_MS, easing: Easing.linear })
    }
  }, [id, x, y, px, py])

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: px.value - 60 }, { translateY: py.value - 48 }],
  }))

  if (!player || player.d === 1) return null

  return (
    <Animated.View pointerEvents="none" style={[styles.tag, style]}>
      <Text style={[styles.tagText, isMe && styles.tagTextMe]} numberOfLines={1}>
        {player.name}
        {hiddenSelf ? '  ·  caché' : ''}
      </Text>
    </Animated.View>
  )
})

// ── Lumière du tir : trait lumineux, flash au canon, étincelle d'impact ──
const ShotEffect = memo(function ShotEffect({ shot }: { shot: ShotEffectData }) {
  const t = useSharedValue(1)

  useEffect(() => {
    t.value = withTiming(0, { duration: 170, easing: Easing.out(Easing.quad) })
  }, [t])

  const burst = useDerivedValue(() => [{ scale: 1 + (1 - t.value) * 0.9 }])

  return (
    <Group opacity={t}>
      {/* Lueur du trait */}
      <Line
        p1={vec(shot.x1, shot.y1)}
        p2={vec(shot.x2, shot.y2)}
        color="rgba(255,196,90,0.85)"
        style="stroke"
        strokeWidth={6}
        strokeCap="round"
      >
        <BlurMask blur={7} style="normal" />
      </Line>
      {/* Cœur du trait */}
      <Line
        p1={vec(shot.x1, shot.y1)}
        p2={vec(shot.x2, shot.y2)}
        color="#FFF6DC"
        style="stroke"
        strokeWidth={1.8}
        strokeCap="round"
      />

      {/* Flash au bout du canon */}
      <Circle cx={shot.x1} cy={shot.y1} r={20}>
        <RadialGradient c={vec(shot.x1, shot.y1)} r={20} colors={['rgba(255,246,210,0.95)', 'rgba(255,150,40,0)']} />
      </Circle>

      {/* Étincelle à l'impact */}
      <Group transform={burst} origin={vec(shot.x2, shot.y2)}>
        <Circle cx={shot.x2} cy={shot.y2} r={14}>
          <RadialGradient c={vec(shot.x2, shot.y2)} r={14} colors={['rgba(255,236,170,0.95)', 'rgba(255,120,30,0)']} />
        </Circle>
      </Group>

      {/* Éclat rouge sur chaque joueur touché */}
      {shot.victims.map((v, i) => (
        <Group key={i} transform={burst} origin={vec(v.x, v.y)}>
          <Circle cx={v.x} cy={v.y} r={34}>
            <RadialGradient c={vec(v.x, v.y)} r={34} colors={['rgba(229,56,59,0.9)', 'rgba(229,56,59,0)']} />
          </Circle>
        </Group>
      ))}
    </Group>
  )
})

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
      ...map.hideouts.map((h) => ({ ...h, color: '#000000' })),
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
      {players
        .filter((p) => p.d !== 1)
        .map((p) => (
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
export default function Tabs1Game({ runId, runName, stakePoints, onClose }: TabProps) {
  const insets = useSafeAreaInsets()

  const [status, setStatus]       = useState<Status>('connecting')
  const [message, setMessage]     = useState<string | null>(null)
  const [map, setMap]             = useState<GameMap | null>(null)
  const [players, setPlayers]     = useState<NetPlayer[]>([])
  const [meId, setMeId]           = useState<number | null>(null)
  const [stake, setStake]         = useState(stakePoints)
  const [points, setPoints]       = useState(0)
  const [pointsTint, setPointsTint] = useState<string | null>(null)
  const [view, setView]           = useState({ w: 0, h: 0 })
  const [showHint, setShowHint]   = useState(false)
  const [effects, setEffects]     = useState<ShotEffectData[]>([])

  const socketRef     = useRef<WebSocket | null>(null)
  const attemptRef    = useRef(0)          // ignore les événements des anciennes connexions
  const refreshedRef  = useRef(false)      // un seul renouvellement de token par tentative
  const lastSentRef   = useRef(0)
  const sendTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null)
  const controlsRef   = useRef<ControlState>({ dx: 0, dy: 0, ax: 0, ay: 0, fire: false })
  const playersRef    = useRef<NetPlayer[]>([])
  const meIdRef       = useRef<number | null>(null)
  const effectIdRef   = useRef(0)
  const cameraInitRef = useRef(false)

  const camX  = useSharedValue(0)
  const camY  = useSharedValue(0)
  const flash = useSharedValue(0)           // éclat rouge quand je suis touché

  // ── Écran en paysage pendant le jeu ─────────────────
  useEffect(() => {
    if (Platform.OS === 'web') return
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {})
    return () => {
      // Retour au portrait en quittant le jeu
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {})
    }
  }, [])

  const haptic = useCallback((kind: 'light' | 'medium' | 'success') => {
    if (Platform.OS === 'web') return
    if (kind === 'success') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
    } else {
      Haptics.impactAsync(
        kind === 'light' ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Medium
      ).catch(() => {})
    }
  }, [])

  // ── Connexion au serveur ────────────────────────────
  const connect = useCallback(async () => {
    const attempt = ++attemptRef.current

    setStatus('connecting')
    setMessage(null)
    setPlayers([])
    setMeId(null)
    setMap(null)
    setEffects([])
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
          playersRef.current = msg.players
          meIdRef.current = msg.you
          setMap(msg.map)
          setMeId(msg.you)
          setPlayers(msg.players)
          setPoints(msg.active_points ?? 0)
          setStake(msg.stake_points ?? stakePoints)
          setStatus('playing')
          setShowHint(true)
          break

        case 'state':
          playersRef.current = msg.players
          setPlayers(msg.players)
          break

        case 'shot': {
          // Lumière du tir : seulement quand quelqu'un tire
          const mine = msg.by === meIdRef.current
          const victims = (msg.hits as number[])
            .map((id) => playersRef.current.find((p) => p.id === id))
            .filter((p): p is NetPlayer => !!p)
            .map((p) => ({ x: p.x, y: p.y }))

          const effect: ShotEffectData = {
            id: ++effectIdRef.current,
            x1: msg.x1, y1: msg.y1, x2: msg.x2, y2: msg.y2,
            mine,
            victims,
          }
          setEffects((prev) => [...prev.slice(-11), effect])
          setTimeout(() => setEffects((prev) => prev.filter((e) => e.id !== effect.id)), 450)

          if (mine) haptic('light')
          if ((msg.hits as number[]).includes(meIdRef.current ?? -1)) {
            haptic('medium')
            flash.value = 0.6
            flash.value = withTiming(0, { duration: 380 })
          }
          break
        }

        case 'points':
          setPoints(msg.active_points)
          setPointsTint(msg.delta > 0 ? COLORS.ok : COLORS.error)
          setTimeout(() => setPointsTint(null), 700)
          break

        case 'killed':
          if (msg.by === meIdRef.current) haptic('success')
          break

        case 'eliminated':
          setStatus('ended')
          setMessage('Tu es éliminé : tes points actifs ne couvrent plus les points en jeu.')
          break

        case 'run_ended':
          setStatus('ended')
          setMessage('Le run est terminé.')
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
      setStatus((prev) => (prev === 'playing' ? prev : prev === 'connecting' ? 'error' : prev))
      setMessage((prev) => prev ?? 'Connexion impossible. Vérifie ton réseau.')
    }

    ws.onclose = () => {
      if (attempt !== attemptRef.current) return
      setStatus((prev) => (prev === 'error' || prev === 'closed' || prev === 'ended' ? prev : 'closed'))
      setMessage((prev) => prev ?? 'Connexion perdue.')
    }
  }, [runId, stakePoints, haptic, flash])

  useEffect(() => {
    connect()
    return () => {
      attemptRef.current++
      if (sendTimerRef.current) clearTimeout(sendTimerRef.current)
      socketRef.current?.close()
    }
  }, [connect])

  // Le conseil d'utilisation disparaît tout seul
  useEffect(() => {
    if (!showHint) return
    const timer = setTimeout(() => setShowHint(false), HINT_MS)
    return () => clearTimeout(timer)
  }, [showHint])

  // ── Envoi des intentions (déplacement, visée, tir) ──
  const flush = useCallback(() => {
    const ws = socketRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return

    const c = controlsRef.current
    const r = (n: number) => Math.round(n * 100) / 100

    ws.send(
      JSON.stringify({ type: 'input', dx: r(c.dx), dy: r(c.dy), ax: r(c.ax), ay: r(c.ay), fire: c.fire })
    )
    lastSentRef.current = Date.now()
  }, [])

  // Au plus un envoi toutes les 50 ms ; l'état le plus récent est toujours envoyé
  const pushInput = useCallback(
    (force: boolean) => {
      if (sendTimerRef.current) {
        clearTimeout(sendTimerRef.current)
        sendTimerRef.current = null
      }
      const wait = INPUT_INTERVAL_MS - (Date.now() - lastSentRef.current)
      if (force || wait <= 0) {
        flush()
        return
      }
      sendTimerRef.current = setTimeout(() => {
        sendTimerRef.current = null
        flush()
      }, wait)
    },
    [flush]
  )

  const onControls = useCallback(
    (next: ControlState) => {
      const prev = controlsRef.current
      controlsRef.current = next

      // Tir et relâchement partent tout de suite, sans attendre
      const urgent =
        next.fire !== prev.fire ||
        (next.dx === 0 && next.dy === 0 && (prev.dx !== 0 || prev.dy !== 0)) ||
        (next.ax === 0 && next.ay === 0 && (prev.ax !== 0 || prev.ay !== 0))

      pushInput(urgent)
    },
    [pushInput]
  )

  // ── Soldats : un emplacement par joueur affiché ─────
  const slotOf = useRef(new Map<number, number>())

  const slotPlayers = useMemo(() => {
    const assigned = slotOf.current
    const ids = new Set(players.map((p) => p.id))
    for (const id of [...assigned.keys()]) {
      if (!ids.has(id)) assigned.delete(id)
    }

    const used = new Set(assigned.values())
    const result: (NetPlayer | null)[] = Array(SLOT_COUNT).fill(null)

    for (const p of players) {
      let slot = assigned.get(p.id)
      if (slot === undefined) {
        slot = Array.from({ length: SLOT_COUNT }, (_, i) => i).find((i) => !used.has(i))
        if (slot === undefined) continue   // plus d'emplacement libre
        assigned.set(p.id, slot)
        used.add(slot)
      }
      result[slot] = p
    }
    return result
  }, [players])

  const me = useMemo(() => players.find((p) => p.id === meId) ?? null, [players, meId])

  // Je suis dans une cachette : les autres ne me voient pas
  const hiddenSelf = useMemo(() => {
    if (!me || !map || me.d === 1) return false
    return map.hideouts.some((h) => me.x >= h.x && me.x <= h.x + h.w && me.y >= h.y && me.y <= h.y + h.h)
  }, [me, map])

  // ── Caméra : centrée sur mon soldat ─────────────────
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

  const cameraTransform = useDerivedValue(() => [
    { translateX: camX.value },
    { translateY: camY.value },
  ])

  const worldStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: camX.value }, { translateY: camY.value }],
  }))

  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.value }))

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setView({ w: width, h: height })
  }

  const playing = status === 'playing' && map !== null

  return (
    <GestureHandlerRootView style={styles.root}>
      <View style={styles.root} onLayout={onLayout}>
        {/* ── Le champ de bataille (Skia) ───────────── */}
        {playing && map ? (
          <Canvas style={StyleSheet.absoluteFill}>
            <Group transform={cameraTransform}>
              <MapLayer map={map} />

              {slotPlayers.map((p, i) => (
                <SoldierSlot
                  key={i}
                  player={p}
                  isMe={!!p && p.id === meId}
                  hiddenSelf={!!p && p.id === meId && hiddenSelf}
                />
              ))}

              {effects.map((e) => (
                <ShotEffect key={e.id} shot={e} />
              ))}
            </Group>

            {/* Atmosphère : bords assombris */}
            <Rect x={0} y={0} width={view.w} height={view.h}>
              <RadialGradient
                c={vec(view.w / 2, view.h / 2)}
                r={Math.max(view.w, view.h) * 0.72}
                colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.6)']}
              />
            </Rect>
          </Canvas>
        ) : null}

        {/* ── Noms des joueurs ──────────────────────── */}
        {playing && map ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.world, { width: map.width, height: map.height }, worldStyle]}
          >
            {slotPlayers.map((p, i) => (
              <NameTag
                key={i}
                player={p}
                isMe={!!p && p.id === meId}
                hiddenSelf={!!p && p.id === meId && hiddenSelf}
              />
            ))}
          </Animated.View>
        ) : null}

        {/* ── Éclat rouge quand je suis touché ──────── */}
        {playing ? (
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, flashStyle]}>
            <LinearGradient
              colors={['rgba(229,56,59,0.55)', 'rgba(229,56,59,0)', 'rgba(229,56,59,0.55)']}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        ) : null}

        {/* ── Commandes (joysticks, boutons FEU) ────── */}
        {playing ? (
          <Tabs1Controls
            width={view.w}
            height={view.h}
            onChange={onControls}
            onTouch={() => setShowHint(false)}
          />
        ) : null}

        {/* ── Conseil d'utilisation ─────────────────── */}
        {playing && showHint ? (
          <Animated.View
            entering={FadeIn.duration(300)}
            exiting={FadeOut.duration(300)}
            pointerEvents="none"
            style={styles.hintWrap}
          >
            <Text style={styles.hintText}>Moitié gauche : se déplacer   ·   Moitié droite : viser</Text>
            <Text style={styles.hintText}>Bouton FEU : tirer (maintenir pour continuer)</Text>
            {Platform.OS === 'web' ? (
              <Text style={styles.hintText}>Clavier : ZQSD / flèches pour avancer, espace pour tirer</Text>
            ) : null}
          </Animated.View>
        ) : null}

        {/* ── Connexion / erreur / fin ──────────────── */}
        {!playing ? (
          <View style={styles.overlay}>
            {status === 'connecting' ? (
              <>
                <ActivityIndicator color={COLORS.orange} size="large" />
                <Text style={styles.overlayText}>Connexion à {runName}…</Text>
              </>
            ) : (
              <>
                <Text style={status === 'ended' ? styles.overlayEnded : styles.overlayError}>
                  {message ?? 'Connexion perdue.'}
                </Text>
                {status !== 'ended' ? (
                  <Pressable onPress={connect} style={styles.retry}>
                    <Text style={styles.retryText}>Se reconnecter</Text>
                  </Pressable>
                ) : null}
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
            <>
              <View style={styles.hudPill}>
                <Text style={[styles.hudPoints, pointsTint ? { color: pointsTint } : null]}>
                  {formatNumber(points)} pts actifs
                </Text>
                {stake > 0 ? (
                  <Text style={styles.hudStake}>   ·   {formatNumber(stake)} en jeu</Text>
                ) : null}
              </View>

              <View style={styles.hudPill}>
                <Text style={styles.hudStake}>
                  {players.filter((p) => p.d !== 1).length} joueur
                  {players.filter((p) => p.d !== 1).length > 1 ? 's' : ''}
                </Text>
              </View>
            </>
          ) : null}
        </View>

        {/* ── Mini-carte ────────────────────────────── */}
        {playing && map ? (
          <View style={[styles.miniMapWrap, { top: insets.top + 56 }]} pointerEvents="none">
            <MiniMap map={map} players={players} meId={meId} />
          </View>
        ) : null}
      </View>
    </GestureHandlerRootView>
  )
}

// ── Styles ────────────────────────────────────────────
const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
    overflow: 'hidden',
  },

  // Noms des joueurs (même repère que le monde)
  world: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  tag: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 120,
    alignItems: 'center',
  },
  tagText: {
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowRadius: 3,
  },
  tagTextMe: {
    color: COLORS.gold,
  },

  // Conseil
  hintWrap: {
    position: 'absolute',
    left: 24,
    right: 24,
    top: '58%',
    alignItems: 'center',
  },
  hintText: {
    color: COLORS.text,
    fontSize: 14,
    lineHeight: 22,
    fontWeight: '700',
    textAlign: 'center',
    opacity: 0.9,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowRadius: 4,
  },

  // Connexion / erreur / fin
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
  overlayEnded: {
    color: COLORS.gold,
    fontSize: 18,
    lineHeight: 26,
    fontWeight: '800',
    textAlign: 'center',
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
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: 'rgba(8,8,14,0.7)',
  },
  hudPoints: {
    color: COLORS.gold,
    fontSize: 13,
    fontWeight: '800',
  },
  hudStake: {
    color: COLORS.muted,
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
