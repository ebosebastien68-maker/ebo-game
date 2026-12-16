// =====================================================
// TAB 1 — JEU (rendu Skia) — components/tabs/tabs1Game.tsx
// =====================================================

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StatusBar,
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
  DashPathEffect,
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
  line:   'rgba(255,255,255,0.14)',
  red:    '#E5383B',
  orange: '#FF8A00',
  gold:   '#FFD166',
  ok:     '#4ADE80',
  error:  '#FF6B6B',
}

const WS_URL = `${API_BASE_URL.replace(/^http/, 'ws')}/ws`

const SMOOTH_MS         = 65
const INPUT_INTERVAL_MS = 33
const HINT_MS           = 6500
const SLOT_COUNT        = 20
const MINIMAP_WIDTH     = 118
const CAMERA_Y_ANCHOR   = 0.74 // place le soldat dans le bas de l'écran (74% de la hauteur)

type PhysicsConfig = {
  speed:          number
  radius:         number
  aimDeadzone:    number
  shotRange:      number
  fireCooldownMs: number
  muzzleForward:  number
  muzzleRight:    number
}

const DEFAULT_PHYSICS: PhysicsConfig = {
  speed:          280,
  radius:         20,
  aimDeadzone:    0.15,
  shotRange:      1200,
  fireCooldownMs: 350,
  muzzleForward:  56,
  muzzleRight:    6.5,
}

// ── Types ─────────────────────────────────────────────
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

type NetPlayer = { id: number; name: string; x: number; y: number; a: number; s: number; d: number }

type ShotEffectData = {
  id: number
  x1: number; y1: number; x2: number; y2: number
  angle: number
  mine: boolean
  victims: { x: number; y: number }[]
}

// ── Physique locale (identique au serveur) ────────────
function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

function limitVector(x: number, y: number): { x: number; y: number } {
  const len = Math.hypot(x, y)
  return len > 1 ? { x: x / len, y: y / len } : { x, y }
}

function collidesObstacles(x: number, y: number, radius: number, obstacles: Rect2[]): boolean {
  for (const o of obstacles) {
    const cx = clamp(x, o.x, o.x + o.w)
    const cy = clamp(y, o.y, o.y + o.h)
    const dx = x - cx
    const dy = y - cy
    if (dx * dx + dy * dy < radius * radius) return true
  }
  return false
}

function resolveLocalCollisions(
  x: number,
  y: number,
  map: GameMap,
  obstacles: Rect2[],
  radius: number
): { x: number; y: number } {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false
    for (const o of obstacles) {
      const cx = clamp(x, o.x, o.x + o.w)
      const cy = clamp(y, o.y, o.y + o.h)
      const dx = x - cx
      const dy = y - cy
      const d2 = dx * dx + dy * dy
      if (d2 >= radius * radius) continue

      if (d2 > 1e-6) {
        const d = Math.sqrt(d2)
        const push = radius - d
        x += (dx / d) * push
        y += (dy / d) * push
      } else {
        const left   = x - o.x
        const right  = o.x + o.w - x
        const top    = y - o.y
        const bottom = o.y + o.h - y
        const m = Math.min(left, right, top, bottom)
        if (m === left)       x = o.x - radius
        else if (m === right) x = o.x + o.w + radius
        else if (m === top)   y = o.y - radius
        else                  y = o.y + o.h + radius
      }
      moved = true
    }
    if (!moved) break
  }

  return {
    x: clamp(x, radius, map.width  - radius),
    y: clamp(y, radius, map.height - radius),
  }
}

function rayRect(ox: number, oy: number, dx: number, dy: number, r: Rect2): number | null {
  let tMin = 0
  let tMax = Infinity
  const axes: [number, number, number, number][] = [
    [ox, dx, r.x, r.x + r.w],
    [oy, dy, r.y, r.y + r.h],
  ]
  for (const [o, d, min, max] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (o < min || o > max) return null
    } else {
      let t1 = (min - o) / d
      let t2 = (max - o) / d
      if (t1 > t2) [t1, t2] = [t2, t1]
      tMin = Math.max(tMin, t1)
      tMax = Math.min(tMax, t2)
      if (tMin > tMax) return null
    }
  }
  return tMin
}

function computeMuzzleWorld(
  x: number,
  y: number,
  angle: number,
  obstacles: Rect2[],
  physics: PhysicsConfig
): { x: number; y: number } {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const mx = x + cos * physics.muzzleForward - sin * physics.muzzleRight
  const my = y + sin * physics.muzzleForward + cos * physics.muzzleRight
  if (collidesObstacles(mx, my, 2, obstacles)) return { x, y }
  return { x: mx, y: my }
}

// ── Renouvellement du token ───────────────────────────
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

function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hexA(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
}

// ── Palettes ──────────────────────────────────────────
const WALL_STYLE: Record<WallKind, { fill: string; edge: string }> = {
  border:   { fill: '#181B22', edge: '#3A404D' },
  concrete: { fill: '#555A64', edge: '#949BA8' },
  brick:    { fill: '#7B4636', edge: '#B67660' },
}

const FLOOR_COLOR: Record<Exclude<FloorKind, 'field'>, string> = {
  concrete: '#2E323A',
  wood:     '#473729',
}

const UNIFORM = {
  me: {
    cloth: '#4F6333', clothDark: '#354422', clothLight: '#6A8247',
    vest: '#28341C', helmet: '#5D733A', helmetDark: '#394924', band: '#FFD166',
  },
  other: {
    cloth: '#8F7C54', clothDark: '#6A5B3D', clothLight: '#AA966A',
    vest: '#4B412D', helmet: '#826F4A', helmetDark: '#58492F', band: '#E5383B',
  },
}

const DEG = Math.PI / 180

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

// ── Décor réaliste ────────────────────────────────────
const MapLayer = memo(function MapLayer({ map }: { map: GameMap }) {
  const patches = useMemo(() => {
    const rand = seeded(1789)
    const colors = ['#3A4A29', '#25301B', '#4D5C35', '#5C4C33', '#2E3C21']
    return Array.from({ length: 150 }, (_, i) => {
      const w = 65 + rand() * 230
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
      {/* Sol de base */}
      <Rect x={0} y={0} width={map.width} height={map.height}>
        <SkLinearGradient
          start={vec(0, 0)}
          end={vec(map.width, map.height)}
          colors={['#35442A', '#28331F', '#303C25']}
        />
      </Rect>
      {patches.map((p) => (
        <Oval key={`p${p.key}`} x={p.x} y={p.y} width={p.w} height={p.h} color={p.color} />
      ))}

      {/* Sols intérieurs */}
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
            : [1, 2, 3, 4, 5].map((i) => (
                <Line
                  key={`b${i}`}
                  p1={vec(z.rect.x + (z.rect.w / 6) * i, z.rect.y)}
                  p2={vec(z.rect.x + (z.rect.w / 6) * i, z.rect.y + z.rect.h)}
                  color="rgba(0,0,0,0.28)"
                  style="stroke"
                  strokeWidth={1}
                />
              ))}
        </Group>
      ))}

      {/* Cachettes : zones d'ombre tactiques */}
      {map.hideouts.map((h, i) => (
        <Group key={`h${i}`}>
          <RoundedRect x={h.x} y={h.y} width={h.w} height={h.h} r={14} color="#040407" />
          <RoundedRect
            x={h.x + 5} y={h.y + 5} width={h.w - 10} height={h.h - 10} r={10}
            color="rgba(255,209,102,0.18)" style="stroke" strokeWidth={1.5}
          />
          {[1, 2, 3].map((k) => (
            <Line
              key={k}
              p1={vec(h.x + 12, h.y + (h.h / 4) * k + 8)}
              p2={vec(h.x + (h.w / 4) * k + 8, h.y + 12)}
              color="rgba(255,255,255,0.06)"
              style="stroke"
              strokeWidth={1.5}
            />
          ))}
        </Group>
      ))}

      {/* Portes */}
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

      {/* Ombres portées */}
      {map.walls.map((w, i) => (
        <Rect key={`sw${i}`} x={w.x + 8} y={w.y + 11} width={w.w} height={w.h} color="rgba(0,0,0,0.45)" />
      ))}
      {map.covers.map((c, i) =>
        c.kind === 'barrel' ? (
          <Circle key={`sc${i}`} cx={c.x + c.w / 2 + 5} cy={c.y + c.h / 2 + 7} r={c.w / 2} color="rgba(0,0,0,0.45)" />
        ) : (
          <RoundedRect key={`sc${i}`} x={c.x + 5} y={c.y + 7} width={c.w} height={c.h} r={4} color="rgba(0,0,0,0.45)" />
        )
      )}

      {/* Murs avec relief */}
      {map.walls.map((w, i) => (
        <Group key={`w${i}`}>
          <Rect x={w.x} y={w.y} width={w.w} height={w.h} color={WALL_STYLE[w.kind].fill} />
          <Rect
            x={w.x + 1} y={w.y + 1} width={w.w - 2} height={w.h - 2}
            color={WALL_STYLE[w.kind].edge} style="stroke" strokeWidth={2}
          />
          {w.kind === 'brick' ? (
            <Rect
              x={w.x + 5} y={w.y + 5} width={Math.max(0, w.w - 10)} height={Math.max(0, w.h - 10)}
              color="rgba(0,0,0,0.18)" style="stroke" strokeWidth={1}
            />
          ) : null}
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
        <RoundedRect x={x} y={y} width={w} height={h} r={3} color="#7F5D35" />
        <RoundedRect x={x + 1} y={y + 1} width={w - 2} height={h - 2} r={3} color="#4A361D" style="stroke" strokeWidth={2} />
        <Line p1={vec(x + 6, y + 6)} p2={vec(x + w - 6, y + h - 6)} color="rgba(50,35,18,0.45)" style="stroke" strokeWidth={2} />
        <Line p1={vec(x + 6, y + h / 2)} p2={vec(x + w - 6, y + h / 2)} color="rgba(0,0,0,0.28)" style="stroke" strokeWidth={2} />
        <Line p1={vec(x + w / 2, y + 6)} p2={vec(x + w / 2, y + h - 6)} color="rgba(0,0,0,0.28)" style="stroke" strokeWidth={2} />
      </Group>
    )
  }

  if (cover.kind === 'barrel') {
    const cx = x + w / 2
    const cy = y + h / 2
    return (
      <Group>
        <Circle cx={cx} cy={cy} r={w / 2} color="#913C2B" />
        <Circle cx={cx} cy={cy} r={w / 2 - 1} color="#582216" style="stroke" strokeWidth={2.5} />
        <Circle cx={cx} cy={cy} r={w * 0.32} color="rgba(0,0,0,0.35)" style="stroke" strokeWidth={2} />
        <Circle cx={cx - w * 0.16} cy={cy - w * 0.16} r={w * 0.1} color="rgba(255,255,255,0.2)" />
      </Group>
    )
  }

  if (cover.kind === 'sandbags') {
    const horizontal = w >= h
    return (
      <Group>
        <RoundedRect x={x} y={y} width={w} height={h} r={10} color="#A08E64" />
        <RoundedRect x={x + 1} y={y + 1} width={w - 2} height={h - 2} r={10} color="#6C5E3F" style="stroke" strokeWidth={2} />
        {[1, 2].map((i) =>
          horizontal ? (
            <Line key={i} p1={vec(x + (w / 3) * i, y + 2)} p2={vec(x + (w / 3) * i, y + h - 2)} color="rgba(55,45,25,0.6)" style="stroke" strokeWidth={1.5} />
          ) : (
            <Line key={i} p1={vec(x + 2, y + (h / 3) * i)} p2={vec(x + w - 2, y + (h / 3) * i)} color="rgba(55,45,25,0.6)" style="stroke" strokeWidth={1.5} />
          )
        )}
      </Group>
    )
  }

  return (
    <Group>
      <RoundedRect x={x} y={y} width={w} height={h} r={2} color="#787D86" />
      <RoundedRect x={x + 1} y={y + 1} width={w - 2} height={h - 2} r={2} color="#A7ACB5" style="stroke" strokeWidth={2} />
    </Group>
  )
}

// ── Modèle du soldat (avec recul d'arme dynamique) ───
function SoldierModel({ isMe, recoil }: { isMe: boolean; recoil?: SharedValue<number> }) {
  const u = isMe ? UNIFORM.me : UNIFORM.other

  const weaponTransform = useDerivedValue(() => [
    { translateX: recoil ? -recoil.value : 0 },
  ])

  return (
    <>
      {/* Anneau tactique au sol */}
      <Circle
        cx={0}
        cy={0}
        r={24}
        color={isMe ? 'rgba(255, 209, 102, 0.32)' : 'rgba(229, 56, 59, 0.22)'}
        style="stroke"
        strokeWidth={1.5}
      />

      {/* Ligne de mire devant le canon (alignée à y = 6.5) */}
      {isMe ? (
        <Line
          p1={vec(58, 6.5)}
          p2={vec(240, 6.5)}
          color="rgba(255, 209, 102, 0.26)"
          style="stroke"
          strokeWidth={1.2}
        >
          <DashPathEffect intervals={[6, 6]} />
        </Line>
      ) : null}

      {/* Sac à dos */}
      <Part x={-21} y={-11} w={13} h={22} r={5} color={u.clothDark} stroke={u.vest} />

      {/* Torse */}
      <Part x={-15} y={-20} w={30} h={40} r={15} color={u.cloth} />
      <Part x={-11} y={-15} w={11} h={8} r={5} color={hexA(u.clothLight, 0.8)} />
      <Part x={-1} y={2} w={12} h={9} r={5} color={hexA(u.clothDark, 0.8)} />
      <Part x={-12} y={6} w={8} h={7} r={4} color={hexA(u.clothLight, 0.6)} />

      {/* Gilet tactique */}
      <Part x={-9} y={-12} w={18} h={24} r={6} color={u.vest} stroke="rgba(0,0,0,0.35)" />
      <Part x={-6} y={-8} w={4} h={6} r={1} color="rgba(0,0,0,0.35)" />
      <Part x={-6} y={0} w={4} h={6} r={1} color="rgba(0,0,0,0.35)" />

      {/* Bras + Fusil (animés par le recul du tir) */}
      <Group transform={weaponTransform}>
        <Part x={-3} y={-8} w={36} h={9} r={4.5} color={u.cloth} rotate={16} />
        <Part x={-1} y={6} w={14} h={9} r={4.5} color={u.cloth} rotate={-15} />
        <Part x={2} y={-13} w={5} h={9} r={1} color={u.band} rotate={16} />

        {/* Fusil d'assaut (axe canon y = 6.5, bout à x = 56) */}
        <Part x={-5} y={2} w={14} h={9} r={2} color="#3A2F26" />
        <Part x={8} y={3} w={24} h={7} r={2} color="#23262B" />
        <Part x={19} y={2} w={18} h={9} r={2} color="#2E3238" />
        <Part x={36} y={5} w={18} h={3} color="#14161A" />
        <Part x={52} y={4.2} w={4} h={4.6} color="#0C0D10" />
        <Part x={14} y={9} w={6} h={10} r={1.5} color="#1A1C20" rotate={10} />
        <Part x={17} y={0} w={7} h={3} r={1} color="#101114" />
        <Part x={12} y={4} w={14} h={1} color="rgba(255,255,255,0.2)" />

        {/* Mains */}
        <Circle cx={13} cy={9} r={4} color="#C79F80" />
        <Circle cx={31} cy={5} r={4} color="#C79F80" />
      </Group>

      {/* Casque */}
      <Circle cx={0} cy={0} r={12}>
        <SkLinearGradient start={vec(-12, -12)} end={vec(12, 12)} colors={[u.helmet, u.helmetDark]} />
      </Circle>
      <Circle cx={0} cy={0} r={11.25} color="rgba(0,0,0,0.4)" style="stroke" strokeWidth={1.5} />
      <Part x={-10} y={-2} w={20} h={3} color="rgba(0,0,0,0.3)" />
      <Part x={4} y={-4} w={5} h={7} r={1.5} color="#15171A" />
      <Circle cx={-3} cy={-5} r={4} color="rgba(255,255,255,0.18)" />
    </>
  )
}

// ── Soldat local ──────────────────────────────────────
const LocalSoldier = memo(function LocalSoldier({
  localX,
  localY,
  localAngle,
  recoil,
  moving,
  dead,
  hiddenSelf,
}: {
  localX: SharedValue<number>
  localY: SharedValue<number>
  localAngle: SharedValue<number>
  recoil: SharedValue<number>
  moving: boolean
  dead: boolean
  hiddenSelf: boolean
}) {
  const alpha = useSharedValue(1)
  const bob   = useSharedValue(0)

  useEffect(() => {
    alpha.value = withTiming(dead ? 0 : hiddenSelf ? 0.55 : 1, { duration: dead ? 1300 : 120 })
  }, [dead, hiddenSelf, alpha])

  useEffect(() => {
    if (moving && !dead) {
      bob.value = withRepeat(
        withSequence(
          withTiming(1,  { duration: 200, easing: Easing.inOut(Easing.quad) }),
          withTiming(-1, { duration: 200, easing: Easing.inOut(Easing.quad) })
        ),
        -1,
        false
      )
    } else {
      bob.value = withTiming(0, { duration: 140 })
    }
  }, [moving, dead, bob])

  const shadowTransform = useDerivedValue(() => [
    { translateX: localX.value + 5 },
    { translateY: localY.value + 7 },
  ])

  const bodyTransform = useDerivedValue(() => [
    { translateX: localX.value },
    { translateY: localY.value },
    { rotate: localAngle.value },
    { scale: 1 + bob.value * 0.025 },
  ])

  return (
    <Group opacity={alpha}>
      <Group transform={shadowTransform}>
        <Oval x={-22} y={-18} width={46} height={40} color="rgba(0,0,0,0.42)">
          <BlurMask blur={4} style="normal" />
        </Oval>
      </Group>

      <Group transform={bodyTransform}>
        <SoldierModel isMe recoil={recoil} />
      </Group>
    </Group>
  )
})

// ── Soldat distant ────────────────────────────────────
const RemoteSoldierSlot = memo(function RemoteSoldierSlot({
  player,
}: {
  player: NetPlayer | null
}) {
  const px    = useSharedValue(0)
  const py    = useSharedValue(0)
  const rot   = useSharedValue(0)
  const alpha = useSharedValue(0)
  const bob   = useSharedValue(0)

  const lastId    = useRef<number | null>(null)
  const unwrapped = useRef(0)

  const id     = player?.id ?? null
  const x      = player?.x ?? 0
  const y      = player?.y ?? 0
  const a      = player?.a ?? 0
  const dead   = player?.d === 1
  const moving = (player?.s ?? 0) > 0.1

  useEffect(() => {
    if (id === null) {
      alpha.value = 0
      lastId.current = null
      return
    }

    if (lastId.current !== id) {
      lastId.current = id
      px.value = x
      py.value = y
      unwrapped.current = a
      rot.value = a
    } else {
      px.value = withTiming(x, { duration: SMOOTH_MS, easing: Easing.linear })
      py.value = withTiming(y, { duration: SMOOTH_MS, easing: Easing.linear })

      let delta = a - unwrapped.current
      delta = Math.atan2(Math.sin(delta), Math.cos(delta))
      unwrapped.current += delta
      rot.value = withTiming(unwrapped.current, { duration: SMOOTH_MS + 35, easing: Easing.linear })
    }

    alpha.value = withTiming(dead ? 0 : 1, { duration: dead ? 1300 : 120 })
  }, [id, x, y, a, dead, px, py, rot, alpha])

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
      <Group transform={shadowTransform}>
        <Oval x={-22} y={-18} width={46} height={40} color="rgba(0,0,0,0.42)">
          <BlurMask blur={4} style="normal" />
        </Oval>
      </Group>

      <Group transform={bodyTransform}>
        <SoldierModel isMe={false} />
      </Group>
    </Group>
  )
})

// ── Étiquettes de nom ─────────────────────────────────
const LocalNameTag = memo(function LocalNameTag({
  name,
  localX,
  localY,
  dead,
  hiddenSelf,
}: {
  name: string
  localX: SharedValue<number>
  localY: SharedValue<number>
  dead: boolean
  hiddenSelf: boolean
}) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: localX.value - 65 }, { translateY: localY.value - 50 }],
  }))

  if (dead) return null

  return (
    <Animated.View pointerEvents="none" style={[styles.tag, style]}>
      <Text style={[styles.tagText, styles.tagTextMe]} numberOfLines={1}>
        {name}
        {hiddenSelf ? ' · caché' : ''}
      </Text>
    </Animated.View>
  )
})

const RemoteNameTag = memo(function RemoteNameTag({
  player,
}: {
  player: NetPlayer | null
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
    transform: [{ translateX: px.value - 65 }, { translateY: py.value - 50 }],
  }))

  if (!player || player.d === 1) return null

  return (
    <Animated.View pointerEvents="none" style={[styles.tag, style]}>
      <Text style={styles.tagText} numberOfLines={1}>
        {player.name}
      </Text>
    </Animated.View>
  )
})

// ── Lumière du tir + douille éjectée + hitmarker ──────
const ShotEffect = memo(function ShotEffect({ shot }: { shot: ShotEffectData }) {
  const t = useSharedValue(1)

  useEffect(() => {
    t.value = withTiming(0, { duration: 185, easing: Easing.out(Easing.quad) })
  }, [t])

  const burst = useDerivedValue(() => [{ scale: 1 + (1 - t.value) * 0.85 }])

  // Douille dorée éjectée sur la droite du fusil
  const casingTransform = useDerivedValue(() => {
    const progress = 1 - t.value
    const ejectAngle = shot.angle + Math.PI / 2 + 0.35
    const dist = progress * 24
    return [
      { translateX: shot.x1 - Math.cos(shot.angle) * 24 + Math.cos(ejectAngle) * dist },
      { translateY: shot.y1 - Math.sin(shot.angle) * 24 + Math.sin(ejectAngle) * dist },
      { rotate: shot.angle + progress * 6 },
    ]
  })

  return (
    <Group opacity={t}>
      {/* Halo lumineux */}
      <Line
        p1={vec(shot.x1, shot.y1)}
        p2={vec(shot.x2, shot.y2)}
        color={shot.mine ? 'rgba(255, 200, 90, 0.85)' : 'rgba(255, 130, 60, 0.8)'}
        style="stroke"
        strokeWidth={7}
        strokeCap="round"
      >
        <BlurMask blur={7} style="normal" />
      </Line>

      {/* Cœur du tir */}
      <Line
        p1={vec(shot.x1, shot.y1)}
        p2={vec(shot.x2, shot.y2)}
        color="#FFF9E6"
        style="stroke"
        strokeWidth={2.2}
        strokeCap="round"
      />

      {/* Flash au bout du canon */}
      <Circle cx={shot.x1} cy={shot.y1} r={22}>
        <RadialGradient
          c={vec(shot.x1, shot.y1)}
          r={22}
          colors={['rgba(255,250,220,1)', 'rgba(255,160,40,0.45)', 'rgba(255,120,20,0)']}
        />
      </Circle>

      {/* Douille éjectée */}
      <Group transform={casingTransform}>
        <RoundedRect x={-2.5} y={-1} width={5} height={2} r={0.8} color="#FFD166" />
      </Group>

      {/* Étincelle à l'impact */}
      <Group transform={burst} origin={vec(shot.x2, shot.y2)}>
        <Circle cx={shot.x2} cy={shot.y2} r={15}>
          <RadialGradient
            c={vec(shot.x2, shot.y2)}
            r={15}
            colors={['rgba(255,240,180,0.95)', 'rgba(255,120,30,0)']}
          />
        </Circle>
      </Group>

      {/* Hitmarker + éclat rouge sur les victimes */}
      {shot.victims.map((v, i) => (
        <Group key={i} transform={burst} origin={vec(v.x, v.y)}>
          <Circle cx={v.x} cy={v.y} r={36}>
            <RadialGradient
              c={vec(v.x, v.y)}
              r={36}
              colors={['rgba(229,56,59,0.92)', 'rgba(229,56,59,0)']}
            />
          </Circle>
          <Line p1={vec(v.x - 10, v.y - 10)} p2={vec(v.x - 4, v.y - 4)} color="#FFFFFF" strokeWidth={2.5} />
          <Line p1={vec(v.x + 10, v.y - 10)} p2={vec(v.x + 4, v.y - 4)} color="#FFFFFF" strokeWidth={2.5} />
          <Line p1={vec(v.x - 10, v.y + 10)} p2={vec(v.x - 4, v.y + 4)} color="#FFFFFF" strokeWidth={2.5} />
          <Line p1={vec(v.x + 10, v.y + 10)} p2={vec(v.x + 4, v.y + 4)} color="#FFFFFF" strokeWidth={2.5} />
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
  localPos,
}: {
  map: GameMap
  players: NetPlayer[]
  meId: number | null
  localPos: { x: number; y: number }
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
        .filter((p) => p.d !== 1 && p.id !== meId)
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
              backgroundColor: COLORS.red,
            }}
          />
        ))}
      {meId !== null ? (
        <View
          style={{
            position: 'absolute',
            left: localPos.x * scale - 3.5,
            top: localPos.y * scale - 3.5,
            width: 7,
            height: 7,
            borderRadius: 3.5,
            backgroundColor: COLORS.gold,
          }}
        />
      ) : null}
    </View>
  )
})

// ── Composant principal ───────────────────────────────
export default function Tabs1Game({ runId, runName, stakePoints, onClose }: TabProps) {
  const insets = useSafeAreaInsets()

  const [status, setStatus]         = useState<Status>('connecting')
  const [message, setMessage]       = useState<string | null>(null)
  const [map, setMap]               = useState<GameMap | null>(null)
  const [players, setPlayers]       = useState<NetPlayer[]>([])
  const [meId, setMeId]             = useState<number | null>(null)
  const [stake, setStake]           = useState(stakePoints)
  const [points, setPoints]         = useState(0)
  const [pointsTint, setPointsTint] = useState<string | null>(null)
  const [view, setView]             = useState({ w: 0, h: 0 })
  const [showHint, setShowHint]     = useState(false)
  const [effects, setEffects]       = useState<ShotEffectData[]>([])
  const [localMoving, setLocalMoving] = useState(false)
  const [hiddenSelf, setHiddenSelf]   = useState(false)
  const [miniLocalPos, setMiniLocalPos] = useState({ x: 0, y: 0 })
  const [fullscreen, setFullscreen]     = useState(false)

  const socketRef     = useRef<WebSocket | null>(null)
  const attemptRef    = useRef(0)
  const refreshedRef  = useRef(false)
  const lastSentRef   = useRef(0)
  const sendTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null)
  const controlsRef   = useRef<ControlState>({
    dx: 0,
    dy: 0,
    turnAngle: null,
    ax: 0,
    ay: 0,
    fire: false,
  })
  const playersRef    = useRef<NetPlayer[]>([])
  const meIdRef       = useRef<number | null>(null)
  const effectIdRef   = useRef(0)
  const mapRef        = useRef<GameMap | null>(null)
  const obstaclesRef  = useRef<Rect2[]>([])
  const physicsRef    = useRef<PhysicsConfig>(DEFAULT_PHYSICS)
  const viewRef       = useRef({ w: 0, h: 0 })

  const predRef = useRef({
    x: 0,
    y: 0,
    angle: -Math.PI / 2,
    initialized: false,
    nextLocalShotAt: 0,
  })

  const localX     = useSharedValue(0)
  const localY     = useSharedValue(0)
  const localAngle = useSharedValue(-Math.PI / 2)
  const recoil     = useSharedValue(0)
  const camX       = useSharedValue(0)
  const camY       = useSharedValue(0)
  const flash      = useSharedValue(0)

  viewRef.current = view

  // ── Mode Plein Écran (Web Fullscreen API + masquage UI secondaire) ──
  const toggleFullscreen = useCallback(async () => {
    const next = !fullscreen
    setFullscreen(next)

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      try {
        if (next && !document.fullscreenElement) {
          await document.documentElement.requestFullscreen?.()
        } else if (!next && document.fullscreenElement) {
          await document.exitFullscreen?.()
        }
      } catch {
        // Certains navigateurs mobiles bloquent requestFullscreen sans geste direct ;
        // l'état React masque quand même le HUD secondaire.
      }
    }
  }, [fullscreen])

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return
    const onFsChange = () => {
      if (!document.fullscreenElement) setFullscreen(false)
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {})
      }
    }
  }, [])

  // ── Orientation paysage sur mobile ──────────────────
  useEffect(() => {
    if (Platform.OS === 'web') return
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {})
    return () => {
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

  // ── Effet de tir local instantané ───────────────────
  const spawnLocalShotEffect = useCallback(() => {
    const currentMap = mapRef.current
    if (!currentMap || !predRef.current.initialized) return

    const { x, y, angle } = predRef.current
    const physics = physicsRef.current
    const obstacles = obstaclesRef.current
    const dirX = Math.cos(angle)
    const dirY = Math.sin(angle)
    const origin = computeMuzzleWorld(x, y, angle, obstacles, physics)

    let reach = physics.shotRange
    for (const o of obstacles) {
      const t = rayRect(origin.x, origin.y, dirX, dirY, o)
      if (t !== null && t < reach) reach = t
    }

    // Recul visuel du fusil
    recoil.value = 5.5
    recoil.value = withTiming(0, { duration: 140, easing: Easing.out(Easing.quad) })

    const effect: ShotEffectData = {
      id: ++effectIdRef.current,
      x1: origin.x,
      y1: origin.y,
      x2: origin.x + dirX * reach,
      y2: origin.y + dirY * reach,
      angle,
      mine: true,
      victims: [],
    }
    setEffects((prev) => [...prev.slice(-11), effect])
    setTimeout(() => setEffects((prev) => prev.filter((e) => e.id !== effect.id)), 400)
    haptic('light')
  }, [haptic, recoil])

  // ── Boucle de simulation locale 60 FPS ──────────────
  useEffect(() => {
    if (status !== 'playing' || !map) return

    let rafId = 0
    let lastFrame = performance.now()
    let lastUiSync = 0

    const step = (now: number) => {
      const dt = Math.min((now - lastFrame) / 1000, 0.05)
      lastFrame = now

      const pred = predRef.current
      const ctrl = controlsRef.current
      const physics = physicsRef.current
      const currentMap = mapRef.current

      if (pred.initialized && currentMap) {
        const move = limitVector(ctrl.dx, ctrl.dy)
        const aim  = limitVector(ctrl.ax, ctrl.ay)
        const isMoving = Math.hypot(move.x, move.y) > 0.01

        if (isMoving) {
          const next = resolveLocalCollisions(
            pred.x + move.x * physics.speed * dt,
            pred.y + move.y * physics.speed * dt,
            currentMap,
            obstaclesRef.current,
            physics.radius
          )
          pred.x = next.x
          pred.y = next.y
        }

        // Rotation : joystick droit > pivot sur place (zone centrale gauche) > direction de marche
        const isAiming = Math.hypot(aim.x, aim.y) >= physics.aimDeadzone
        let targetAngle = pred.angle
        if (isAiming) {
          targetAngle = Math.atan2(aim.y, aim.x)
        } else if (ctrl.turnAngle !== null) {
          targetAngle = ctrl.turnAngle
        } else if (isMoving) {
          targetAngle = Math.atan2(move.y, move.x)
        }

        // Interpolation angulaire douce pour des rotations précises sans à-coups
        const diff = Math.atan2(Math.sin(targetAngle - pred.angle), Math.cos(targetAngle - pred.angle))
        const turnFactor = Math.min(1, dt * 22)
        pred.angle += diff * turnFactor

        localX.value = pred.x
        localY.value = pred.y
        localAngle.value = pred.angle

        // Caméra positionnant le joueur dans le bas de l'écran (CAMERA_Y_ANCHOR = 0.74)
        const vw = viewRef.current.w
        const vh = viewRef.current.h
        if (vw > 0 && vh > 0) {
          camX.value = vw * 0.5 - pred.x
          camY.value = vh * CAMERA_Y_ANCHOR - pred.y
        }

        const epochNow = Date.now()
        if (ctrl.fire && epochNow >= pred.nextLocalShotAt) {
          pred.nextLocalShotAt = epochNow + physics.fireCooldownMs
          spawnLocalShotEffect()
        }

        if (now - lastUiSync > 90) {
          lastUiSync = now
          setLocalMoving((prev) => (prev !== isMoving ? isMoving : prev))
          setMiniLocalPos({ x: pred.x, y: pred.y })
          const inHideout = currentMap.hideouts.some(
            (h) => pred.x >= h.x && pred.x <= h.x + h.w && pred.y >= h.y && pred.y <= h.y + h.h
          )
          setHiddenSelf((prev) => (prev !== inHideout ? inHideout : prev))
        }
      }

      rafId = requestAnimationFrame(step)
    }

    rafId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafId)
  }, [status, map, localX, localY, localAngle, camX, camY, spawnLocalShotEffect])

  // ── Connexion WebSocket ─────────────────────────────
  const connect = useCallback(async () => {
    const attempt = ++attemptRef.current

    setStatus('connecting')
    setMessage(null)
    setPlayers([])
    setMeId(null)
    setMap(null)
    setEffects([])
    predRef.current.initialized = false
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
        case 'joined': {
          refreshedRef.current = false
          const loadedMap: GameMap = msg.map
          mapRef.current = loadedMap
          obstaclesRef.current = [...loadedMap.walls, ...loadedMap.covers]
          if (msg.physics) physicsRef.current = { ...DEFAULT_PHYSICS, ...msg.physics }

          playersRef.current = msg.players
          meIdRef.current = msg.you

          const self = (msg.players as NetPlayer[]).find((p) => p.id === msg.you)
          if (self) {
            predRef.current.x = self.x
            predRef.current.y = self.y
            predRef.current.angle = self.a
            predRef.current.initialized = true
            localX.value = self.x
            localY.value = self.y
            localAngle.value = self.a
            setMiniLocalPos({ x: self.x, y: self.y })
            const inHideout = loadedMap.hideouts.some(
              (h) => self.x >= h.x && self.x <= h.x + h.w && self.y >= h.y && self.y <= h.y + h.h
            )
            setHiddenSelf(inHideout)
          }

          setMap(loadedMap)
          setMeId(msg.you)
          setPlayers(msg.players)
          setPoints(msg.active_points ?? 0)
          setStake(msg.stake_points ?? stakePoints)
          setStatus('playing')
          setShowHint(true)
          break
        }

        case 'state': {
          const list = msg.players as NetPlayer[]
          playersRef.current = list
          setPlayers(list)

          const serverMe = list.find((p) => p.id === meIdRef.current)
          if (serverMe && predRef.current.initialized) {
            const errX = serverMe.x - predRef.current.x
            const errY = serverMe.y - predRef.current.y
            const dist = Math.hypot(errX, errY)

            if (dist > 140) {
              predRef.current.x = serverMe.x
              predRef.current.y = serverMe.y
            } else if (dist > 18) {
              predRef.current.x += errX * 0.25
              predRef.current.y += errY * 0.25
            }
          }
          break
        }

        case 'shot': {
          const mine = msg.by === meIdRef.current
          const victims = (msg.hits as number[])
            .map((id) => playersRef.current.find((p) => p.id === id))
            .filter((p): p is NetPlayer => !!p)
            .map((p) => ({ x: p.x, y: p.y }))

          if (!mine || victims.length > 0) {
            const angle = Math.atan2(msg.y2 - msg.y1, msg.x2 - msg.x1)
            const effect: ShotEffectData = {
              id: ++effectIdRef.current,
              x1: msg.x1,
              y1: msg.y1,
              x2: msg.x2,
              y2: msg.y2,
              angle,
              mine,
              victims,
            }
            setEffects((prev) => [...prev.slice(-11), effect])
            setTimeout(() => setEffects((prev) => prev.filter((e) => e.id !== effect.id)), 400)
          }

          if ((msg.hits as number[]).includes(meIdRef.current ?? -1)) {
            haptic('medium')
            flash.value = 0.65
            flash.value = withTiming(0, { duration: 360 })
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
  }, [runId, stakePoints, haptic, flash, localX, localY, localAngle])

  useEffect(() => {
    connect()
    return () => {
      attemptRef.current++
      if (sendTimerRef.current) clearTimeout(sendTimerRef.current)
      socketRef.current?.close()
    }
  }, [connect])

  useEffect(() => {
    if (!showHint) return
    const timer = setTimeout(() => setShowHint(false), HINT_MS)
    return () => clearTimeout(timer)
  }, [showHint])

  // ── Envoi des intentions au serveur ─────────────────
  const flush = useCallback(() => {
    const ws = socketRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return

    const c = controlsRef.current
    const r = (n: number) => Math.round(n * 100) / 100

    ws.send(
      JSON.stringify({
        type: 'input',
        dx: r(c.dx),
        dy: r(c.dy),
        turn: c.turnAngle !== null ? Math.round(c.turnAngle * 1000) / 1000 : undefined,
        ax: r(c.ax),
        ay: r(c.ay),
        fire: c.fire,
      })
    )
    lastSentRef.current = Date.now()
  }, [])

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

      const urgent =
        next.fire !== prev.fire ||
        (next.dx === 0 && next.dy === 0 && (prev.dx !== 0 || prev.dy !== 0)) ||
        (next.ax === 0 && next.ay === 0 && (prev.ax !== 0 || prev.ay !== 0))

      pushInput(urgent)
    },
    [pushInput]
  )

  // ── Emplacements des joueurs distants ───────────────
  const slotOf = useRef(new Map<number, number>())

  const remoteSlots = useMemo(() => {
    const remotes = players.filter((p) => p.id !== meId)
    const assigned = slotOf.current
    const ids = new Set(remotes.map((p) => p.id))
    for (const id of [...assigned.keys()]) {
      if (!ids.has(id)) assigned.delete(id)
    }

    const used = new Set(assigned.values())
    const result: (NetPlayer | null)[] = Array(SLOT_COUNT).fill(null)

    for (const p of remotes) {
      let slot = assigned.get(p.id)
      if (slot === undefined) {
        slot = Array.from({ length: SLOT_COUNT }, (_, i) => i).find((i) => !used.has(i))
        if (slot === undefined) continue
        assigned.set(p.id, slot)
        used.add(slot)
      }
      result[slot] = p
    }
    return result
  }, [players, meId])

  const me = useMemo(() => players.find((p) => p.id === meId) ?? null, [players, meId])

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
  const topOffset = fullscreen ? 10 : insets.top + 8

  return (
    <GestureHandlerRootView style={styles.root}>
      <StatusBar hidden={fullscreen} />

      <View style={styles.root} onLayout={onLayout}>
        {/* ── Champ de bataille (Skia) ──────────────── */}
        {playing && map ? (
          <Canvas style={StyleSheet.absoluteFill}>
            <Group transform={cameraTransform}>
              <MapLayer map={map} />

              {remoteSlots.map((p, i) => (
                <RemoteSoldierSlot key={i} player={p} />
              ))}

              {me ? (
                <LocalSoldier
                  localX={localX}
                  localY={localY}
                  localAngle={localAngle}
                  recoil={recoil}
                  moving={localMoving}
                  dead={me.d === 1}
                  hiddenSelf={hiddenSelf}
                />
              ) : null}

              {effects.map((e) => (
                <ShotEffect key={e.id} shot={e} />
              ))}
            </Group>

            {/* Vignette atmosphérique */}
            <Rect x={0} y={0} width={view.w} height={view.h}>
              <RadialGradient
                c={vec(view.w / 2, view.h * 0.6)}
                r={Math.max(view.w, view.h) * 0.78}
                colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.55)']}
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
            {remoteSlots.map((p, i) => (
              <RemoteNameTag key={i} player={p} />
            ))}
            {me ? (
              <LocalNameTag
                name={me.name}
                localX={localX}
                localY={localY}
                dead={me.d === 1}
                hiddenSelf={hiddenSelf}
              />
            ) : null}
          </Animated.View>
        ) : null}

        {/* ── Éclat rouge quand touché ──────────────── */}
        {playing ? (
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, flashStyle]}>
            <LinearGradient
              colors={['rgba(229,56,59,0.55)', 'rgba(229,56,59,0)', 'rgba(229,56,59,0.55)']}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        ) : null}

        {/* ── Commandes ─────────────────────────────── */}
        {playing ? (
          <Tabs1Controls
            width={view.w}
            height={view.h}
            onChange={onControls}
            onTouch={() => setShowHint(false)}
          />
        ) : null}

        {/* ── Conseil rapide ────────────────────────── */}
        {playing && showHint ? (
          <Animated.View
            entering={FadeIn.duration(250)}
            exiting={FadeOut.duration(250)}
            pointerEvents="none"
            style={styles.hintWrap}
          >
            <Text style={styles.hintText}>
              Gauche : centre = pivoter · milieu = marcher · bord = courir   ·   Droite : viser & tirer
            </Text>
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

        {/* ── HUD haut (épuré en mode Plein Écran) ──── */}
        <View style={[styles.hud, { top: topOffset }]} pointerEvents="box-none">
          {!fullscreen ? (
            <Pressable onPress={onClose} style={styles.hudButton}>
              <Text style={styles.hudButtonText}>← Quitter</Text>
            </Pressable>
          ) : (
            <View />
          )}

          {playing ? (
            <View style={styles.hudCenter}>
              <View style={styles.hudPill}>
                <Text style={[styles.hudPoints, pointsTint ? { color: pointsTint } : null]}>
                  {formatNumber(points)} pts
                </Text>
                {!fullscreen && stake > 0 ? (
                  <Text style={styles.hudStake}>  ·  {formatNumber(stake)} en jeu</Text>
                ) : null}
              </View>

              {!fullscreen ? (
                <View style={styles.hudPill}>
                  <Text style={styles.hudStake}>
                    {players.filter((p) => p.d !== 1).length} j.
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}

          {playing ? (
            <Pressable onPress={toggleFullscreen} style={styles.hudButton}>
              <Text style={styles.hudButtonText}>
                {fullscreen ? '⤢ Réduire' : '⛶ Plein écran'}
              </Text>
            </Pressable>
          ) : (
            <View />
          )}
        </View>

        {/* ── Mini-carte (masquée en mode Plein Écran) ── */}
        {playing && map && !fullscreen ? (
          <View style={[styles.miniMapWrap, { top: topOffset + 46 }]} pointerEvents="none">
            <MiniMap map={map} players={players} meId={meId} localPos={miniLocalPos} />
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

  world: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  tag: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 130,
    alignItems: 'center',
  },
  tagText: {
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowRadius: 3,
  },
  tagTextMe: {
    color: COLORS.gold,
  },

  hintWrap: {
    position: 'absolute',
    left: 24,
    right: 24,
    top: '48%',
    alignItems: 'center',
  },
  hintText: {
    color: COLORS.text,
    fontSize: 12.5,
    fontWeight: '700',
    textAlign: 'center',
    opacity: 0.92,
    backgroundColor: 'rgba(8,8,14,0.68)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    overflow: 'hidden',
  },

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

  hud: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  hudCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hudButton: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: 'rgba(8,8,14,0.72)',
  },
  hudButtonText: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '700',
  },
  hudPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: 'rgba(8,8,14,0.72)',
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

  miniMapWrap: {
    position: 'absolute',
    right: 16,
  },
  miniMap: {
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: 'rgba(8,8,14,0.75)',
    overflow: 'hidden',
  },
})
