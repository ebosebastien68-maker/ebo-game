// =====================================================
// COMMANDES DU TAB 1 — components/tabs/tabs1Controls.tsx
// =====================================================

import React, { useCallback, useEffect, useMemo, useRef } from 'react'
import { Platform, StyleSheet, Text, View, ViewStyle } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

export type ControlState = {
  dx: number
  dy: number
  turnAngle: number | null // pivot sur place sans avancer
  ax: number
  ay: number
  fire: boolean
}

type Props = {
  width:      number
  height:     number
  playerPos?: { x: number; y: number }
  camPos?:    { x: number; y: number }
  onChange:   (state: ControlState) => void
  onTouch?:   () => void
}

const COLORS = {
  orange: '#FF8A00',
  gold:   '#FFD166',
  red:    '#E5383B',
  text:   '#F4EFE6',
}

const JOY_RADIUS       = 64
const PIVOT_THRESHOLD  = 0.24 // 0 à 24% : pivot sur place sans avancer
const WALK_THRESHOLD   = 0.65 // 24% à 65% : marche lente (45% vitesse), > 65% : course
const AIM_DEADZONE     = 0.14
const AIM_AUTOFIRE     = 0.86 // > 86% sur le joystick de visée : tir automatique
const FIRE_SIZE        = 82

function MoveStickZone({
  left,
  width,
  height,
  onMove,
  onTouch,
}: {
  left: number
  width: number
  height: number
  onMove: (dx: number, dy: number, turnAngle: number | null) => void
  onTouch?: () => void
}) {
  const baseX   = useSharedValue(0)
  const baseY   = useSharedValue(0)
  const thumbX  = useSharedValue(0)
  const thumbY  = useSharedValue(0)
  const opacity = useSharedValue(0)
  const mode    = useSharedValue(0) // 0: repos, 1: pivot, 2: marche, 3: course

  const moveRef  = useRef(onMove)
  const touchRef = useRef(onTouch)
  moveRef.current  = onMove
  touchRef.current = onTouch

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .maxPointers(1)
        .onBegin((e) => {
          baseX.value = left + e.x
          baseY.value = e.y
          thumbX.value = 0
          thumbY.value = 0
          mode.value = 1
          opacity.value = withTiming(1, { duration: 70 })
          touchRef.current?.()
        })
        .onUpdate((e) => {
          let rawX = e.translationX
          let rawY = e.translationY
          const dist = Math.hypot(rawX, rawY)

          if (dist > JOY_RADIUS) {
            rawX = (rawX / dist) * JOY_RADIUS
            rawY = (rawY / dist) * JOY_RADIUS
          }
          thumbX.value = rawX
          thumbY.value = rawY

          const ratio = Math.min(1, dist / JOY_RADIUS)
          if (ratio < 0.05) {
            mode.value = 1
            moveRef.current(0, 0, null)
            return
          }

          const nx = rawX / dist
          const ny = rawY / dist
          const angle = Math.atan2(ny, nx)

          if (ratio < PIVOT_THRESHOLD) {
            // Zone 1 : pivot sur place sans se déplacer
            mode.value = 1
            moveRef.current(0, 0, angle)
          } else if (ratio < WALK_THRESHOLD) {
            // Zone 2 : marche tactique lente (45% de la vitesse)
            mode.value = 2
            const speed = 0.45
            moveRef.current(nx * speed, ny * speed, null)
          } else {
            // Zone 3 : course progressive (75% à 100%)
            mode.value = 3
            const t = (ratio - WALK_THRESHOLD) / (1 - WALK_THRESHOLD)
            const speed = 0.75 + t * 0.25
            moveRef.current(nx * speed, ny * speed, null)
          }
        })
        .onFinalize(() => {
          opacity.value = withTiming(0, { duration: 110 })
          thumbX.value = 0
          thumbY.value = 0
          mode.value = 0
          moveRef.current(0, 0, null)
        }),
    [left, baseX, baseY, thumbX, thumbY, opacity, mode]
  )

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
    <>
      <GestureDetector gesture={gesture}>
        <View style={{ position: 'absolute', left, top: 0, width, height }} />
      </GestureDetector>

      <Animated.View pointerEvents="none" style={[styles.joyBase, baseStyle]}>
        {/* Anneau extérieur (course) */}
        <View style={styles.joyRing} />
        {/* Anneau intermédiaire (marche) */}
        <View style={styles.joyWalkRing} />
        {/* Cercle central (pivot sur place) */}
        <View style={styles.joyPivotRing} />

        <Animated.View style={[styles.joyThumbWrap, thumbStyle]}>
          <LinearGradient
            colors={[COLORS.orange, COLORS.gold]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.joyThumb}
          />
        </Animated.View>
      </Animated.View>
    </>
  )
}

function AimStickZone({
  left,
  width,
  height,
  onAim,
  onTouch,
}: {
  left: number
  width: number
  height: number
  onAim: (ax: number, ay: number, autoFire: boolean) => void
  onTouch?: () => void
}) {
  const baseX    = useSharedValue(0)
  const baseY    = useSharedValue(0)
  const thumbX   = useSharedValue(0)
  const thumbY   = useSharedValue(0)
  const opacity  = useSharedValue(0)
  const firingSV = useSharedValue(0)

  const aimRef   = useRef(onAim)
  const touchRef = useRef(onTouch)
  aimRef.current   = onAim
  touchRef.current = onTouch

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .maxPointers(1)
        .onBegin((e) => {
          baseX.value = left + e.x
          baseY.value = e.y
          thumbX.value = 0
          thumbY.value = 0
          firingSV.value = 0
          opacity.value = withTiming(1, { duration: 70 })
          touchRef.current?.()
        })
        .onUpdate((e) => {
          let rawX = e.translationX
          let rawY = e.translationY
          const dist = Math.hypot(rawX, rawY)
          if (dist > JOY_RADIUS) {
            rawX = (rawX / dist) * JOY_RADIUS
            rawY = (rawY / dist) * JOY_RADIUS
          }
          thumbX.value = rawX
          thumbY.value = rawY

          const vx = rawX / JOY_RADIUS
          const vy = rawY / JOY_RADIUS
          const ratio = Math.hypot(vx, vy)

          if (ratio < AIM_DEADZONE) {
            firingSV.value = 0
            aimRef.current(0, 0, false)
            return
          }

          const autoFire = ratio >= AIM_AUTOFIRE
          firingSV.value = autoFire ? 1 : 0
          aimRef.current(vx, vy, autoFire)
        })
        .onFinalize(() => {
          opacity.value = withTiming(0, { duration: 110 })
          thumbX.value = 0
          thumbY.value = 0
          firingSV.value = 0
          aimRef.current(0, 0, false)
        }),
    [left, baseX, baseY, thumbX, thumbY, opacity, firingSV]
  )

  const baseStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [
      { translateX: baseX.value - JOY_RADIUS },
      { translateY: baseY.value - JOY_RADIUS },
    ],
  }))

  const ringStyle = useAnimatedStyle(() => ({
    borderColor: firingSV.value > 0.5 ? 'rgba(229, 56, 59, 0.9)' : 'rgba(255, 255, 255, 0.35)',
    borderWidth: firingSV.value > 0.5 ? 2.5 : 1.5,
  }))

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: thumbX.value }, { translateY: thumbY.value }],
  }))

  return (
    <>
      <GestureDetector gesture={gesture}>
        <View style={{ position: 'absolute', left, top: 0, width, height }} />
      </GestureDetector>

      <Animated.View pointerEvents="none" style={[styles.joyBase, baseStyle]}>
        <Animated.View style={[styles.joyRing, ringStyle]} />
        <View style={styles.joyWalkRing} />
        <Animated.View style={[styles.joyThumbWrap, thumbStyle]}>
          <LinearGradient
            colors={[COLORS.red, COLORS.orange]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.joyThumb}
          />
        </Animated.View>
      </Animated.View>
    </>
  )
}

function FireButton({
  style,
  onPress,
}: {
  style: ViewStyle
  onPress: (down: boolean) => void
}) {
  const pressed = useSharedValue(0)
  const pressRef = useRef(onPress)
  pressRef.current = onPress

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .maxPointers(1)
        .onBegin(() => {
          pressed.value = withTiming(1, { duration: 40 })
          pressRef.current(true)
        })
        .onFinalize(() => {
          pressed.value = withTiming(0, { duration: 90 })
          pressRef.current(false)
        }),
    [pressed]
  )

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - pressed.value * 0.12 }],
    opacity: 0.62 + pressed.value * 0.38,
  }))

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={[styles.fire, style, animatedStyle]}>
        <LinearGradient
          colors={[COLORS.red, COLORS.orange]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.fireFill}
        >
          <View style={styles.fireRing} />
          <Text style={styles.fireText}>FEU</Text>
        </LinearGradient>
      </Animated.View>
    </GestureDetector>
  )
}

export default function Tabs1Controls({ width, height, onChange, onTouch }: Props) {
  const insets = useSafeAreaInsets()

  const stickMove = useRef<{ dx: number; dy: number; turnAngle: number | null }>({
    dx: 0,
    dy: 0,
    turnAngle: null,
  })
  const stickAim  = useRef<{ ax: number; ay: number; autoFire: boolean }>({
    ax: 0,
    ay: 0,
    autoFire: false,
  })
  const keyboard  = useRef({ x: 0, y: 0, fire: false })
  const fireLeft  = useRef(false)
  const fireRight = useRef(false)

  const changeRef = useRef(onChange)
  changeRef.current = onChange

  const emit = useCallback(() => {
    const hasStickMove =
      stickMove.current.dx !== 0 ||
      stickMove.current.dy !== 0 ||
      stickMove.current.turnAngle !== null

    const dx = hasStickMove ? stickMove.current.dx : keyboard.current.x
    const dy = hasStickMove ? stickMove.current.dy : keyboard.current.y
    const turnAngle = hasStickMove ? stickMove.current.turnAngle : null

    changeRef.current({
      dx,
      dy,
      turnAngle,
      ax: stickAim.current.ax,
      ay: stickAim.current.ay,
      fire:
        fireLeft.current ||
        fireRight.current ||
        stickAim.current.autoFire ||
        keyboard.current.fire,
    })
  }, [])

  const onMoveVector = useCallback(
    (dx: number, dy: number, turnAngle: number | null) => {
      stickMove.current = { dx, dy, turnAngle }
      emit()
    },
    [emit]
  )

  const onAimVector = useCallback(
    (ax: number, ay: number, autoFire: boolean) => {
      stickAim.current = { ax, ay, autoFire }
      emit()
    },
    [emit]
  )

  const onFireLeft = useCallback(
    (down: boolean) => {
      fireLeft.current = down
      emit()
    },
    [emit]
  )

  const onFireRight = useCallback(
    (down: boolean) => {
      fireRight.current = down
      emit()
    },
    [emit]
  )

  // Clavier web : ZQSD / WASD / flèches + Shift (marche lente) + Espace (tir)
  useEffect(() => {
    if (Platform.OS !== 'web') return

    const pressed = new Set<string>()

    const refresh = () => {
      const left  = pressed.has('arrowleft')  || pressed.has('a') || pressed.has('q')
      const right = pressed.has('arrowright') || pressed.has('d')
      const up    = pressed.has('arrowup')    || pressed.has('w') || pressed.has('z')
      const down  = pressed.has('arrowdown')  || pressed.has('s')
      const slow  = pressed.has('shift')

      let x = (right ? 1 : 0) - (left ? 1 : 0)
      let y = (down ? 1 : 0) - (up ? 1 : 0)
      const len = Math.hypot(x, y)
      if (len > 0) {
        const speed = slow ? 0.45 : 1
        x = (x / len) * speed
        y = (y / len) * speed
      }
      keyboard.current = { x, y, fire: pressed.has(' ') }
      emit()
    }

    const down = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase()
      if (key === ' ') e.preventDefault()
      if (pressed.has(key)) return
      pressed.add(key)
      refresh()
    }
    const up = (e: KeyboardEvent) => {
      pressed.delete(e.key.toLowerCase())
      refresh()
    }
    const blur = () => {
      pressed.clear()
      refresh()
    }

    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [emit])

  if (width === 0 || height === 0) return null

  const margin = 22
  const fireBottom = Math.max(insets.bottom, 12) + margin

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <MoveStickZone
        left={0}
        width={width / 2}
        height={height}
        onMove={onMoveVector}
        onTouch={onTouch}
      />
      <AimStickZone
        left={width / 2}
        width={width / 2}
        height={height}
        onAim={onAimVector}
        onTouch={onTouch}
      />

      <FireButton
        style={{ left: Math.max(insets.left, 12) + margin, top: height / 2 - FIRE_SIZE / 2 }}
        onPress={onFireLeft}
      />
      <FireButton
        style={{ right: Math.max(insets.right, 12) + margin, bottom: fireBottom }}
        onPress={onFireRight}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  joyBase: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: JOY_RADIUS * 2,
    height: JOY_RADIUS * 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  joyRing: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: JOY_RADIUS,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.35)',
    backgroundColor: 'rgba(8,8,14,0.32)',
  },
  joyWalkRing: {
    position: 'absolute',
    width: JOY_RADIUS * 2 * WALK_THRESHOLD,
    height: JOY_RADIUS * 2 * WALK_THRESHOLD,
    borderRadius: JOY_RADIUS * WALK_THRESHOLD,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  joyPivotRing: {
    position: 'absolute',
    width: JOY_RADIUS * 2 * PIVOT_THRESHOLD,
    height: JOY_RADIUS * 2 * PIVOT_THRESHOLD,
    borderRadius: JOY_RADIUS * PIVOT_THRESHOLD,
    borderWidth: 1,
    borderColor: 'rgba(255,209,102,0.45)',
    backgroundColor: 'rgba(255,209,102,0.08)',
  },
  joyThumbWrap: {
    width: 48,
    height: 48,
  },
  joyThumb: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.55)',
  },

  fire: {
    position: 'absolute',
    width: FIRE_SIZE,
    height: FIRE_SIZE,
    borderRadius: FIRE_SIZE / 2,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.45)',
    elevation: 6,
  },
  fireFill: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fireRing: {
    position: 'absolute',
    width: FIRE_SIZE - 22,
    height: FIRE_SIZE - 22,
    borderRadius: (FIRE_SIZE - 22) / 2,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.45)',
  },
  fireText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
})
