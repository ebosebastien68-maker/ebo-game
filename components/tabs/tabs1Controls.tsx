// =====================================================
// COMMANDES DU TAB 1 — components/tabs/tabs1Controls.tsx
//
// Disposition (écran en paysage, comme un jeu de guerre sur Android) :
//   • moitié gauche : joystick de DÉPLACEMENT, flottant (apparaît sous le doigt)
//   • moitié droite : joystick de VISÉE, flottant
//   • deux boutons FEU fixes, un de chaque côté de l'écran
//   • web : la souris fonctionne comme le doigt ; clavier ZQSD/WASD ou flèches
//     pour avancer, barre d'espace pour tirer
//
// Les gestes passent par react-native-gesture-handler : plusieurs doigts
// en même temps, position exacte du doigt, souris sur le web.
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
  ax: number
  ay: number
  fire: boolean
}

type Props = {
  width:    number
  height:   number
  onChange: (state: ControlState) => void
  onTouch?: () => void
}

const COLORS = {
  orange: '#FF8A00',
  gold:   '#FFD166',
  red:    '#E5383B',
  text:   '#F4EFE6',
}

const JOY_RADIUS   = 62
const JOY_DEADZONE = 0.08
const FIRE_SIZE    = 88

// ── Joystick flottant : zone tactile + visuel ─────────
function StickZone({
  left,
  width,
  height,
  colors,
  onVector,
  onTouch,
}: {
  left: number
  width: number
  height: number
  colors: [string, string]
  onVector: (x: number, y: number) => void
  onTouch?: () => void
}) {
  const baseX   = useSharedValue(0)
  const baseY   = useSharedValue(0)
  const thumbX  = useSharedValue(0)
  const thumbY  = useSharedValue(0)
  const opacity = useSharedValue(0)

  // Les rappels les plus récents, sans recréer le geste
  const vectorRef = useRef(onVector)
  const touchRef  = useRef(onTouch)
  vectorRef.current = onVector
  touchRef.current  = onTouch

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .maxPointers(1)
        .onBegin((e) => {
          // Position du doigt dans la zone → position dans l'écran
          baseX.value = left + e.x
          baseY.value = e.y
          thumbX.value = 0
          thumbY.value = 0
          opacity.value = withTiming(1, { duration: 120 })
          touchRef.current?.()
        })
        .onUpdate((e) => {
          let dx = e.translationX
          let dy = e.translationY
          const dist = Math.hypot(dx, dy)
          if (dist > JOY_RADIUS) {
            dx = (dx / dist) * JOY_RADIUS
            dy = (dy / dist) * JOY_RADIUS
          }
          thumbX.value = dx
          thumbY.value = dy

          let vx = dx / JOY_RADIUS
          let vy = dy / JOY_RADIUS
          if (Math.hypot(vx, vy) < JOY_DEADZONE) {
            vx = 0
            vy = 0
          }
          vectorRef.current(vx, vy)
        })
        .onFinalize(() => {
          opacity.value = withTiming(0, { duration: 150 })
          thumbX.value = withTiming(0, { duration: 100 })
          thumbY.value = withTiming(0, { duration: 100 })
          vectorRef.current(0, 0)
        }),
    [left, baseX, baseY, thumbX, thumbY, opacity]
  )

  return (
    <>
      <GestureDetector gesture={gesture}>
        <View style={{ position: 'absolute', left, top: 0, width, height }} />
      </GestureDetector>
      <StickVisual
        baseX={baseX}
        baseY={baseY}
        thumbX={thumbX}
        thumbY={thumbY}
        opacity={opacity}
        colors={colors}
      />
    </>
  )
}

function StickVisual({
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
      <View style={styles.joyRing} />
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

// ── Bouton FEU (maintenir pour tirer) ─────────────────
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
          pressed.value = withTiming(1, { duration: 60 })
          pressRef.current(true)
        })
        .onFinalize(() => {
          pressed.value = withTiming(0, { duration: 120 })
          pressRef.current(false)
        }),
    [pressed]
  )

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - pressed.value * 0.1 }],
    opacity: 0.85 + pressed.value * 0.15,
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

// ── Commandes ─────────────────────────────────────────
export default function Tabs1Controls({ width, height, onChange, onTouch }: Props) {
  const insets = useSafeAreaInsets()

  // État courant de chaque source de commande
  const stickMove = useRef({ x: 0, y: 0 })
  const stickAim  = useRef({ x: 0, y: 0 })
  const keyboard  = useRef({ x: 0, y: 0, fire: false })
  const fireLeft  = useRef(false)
  const fireRight = useRef(false)

  const changeRef = useRef(onChange)
  changeRef.current = onChange

  // Fusionne toutes les sources et prévient le jeu
  const emit = useCallback(() => {
    const move =
      stickMove.current.x !== 0 || stickMove.current.y !== 0
        ? stickMove.current
        : { x: keyboard.current.x, y: keyboard.current.y }

    changeRef.current({
      dx: move.x,
      dy: move.y,
      ax: stickAim.current.x,
      ay: stickAim.current.y,
      fire: fireLeft.current || fireRight.current || keyboard.current.fire,
    })
  }, [])

  const onMoveVector = useCallback((x: number, y: number) => {
    stickMove.current = { x, y }
    emit()
  }, [emit])

  const onAimVector = useCallback((x: number, y: number) => {
    stickAim.current = { x, y }
    emit()
  }, [emit])

  const onFireLeft = useCallback((down: boolean) => {
    fireLeft.current = down
    emit()
  }, [emit])

  const onFireRight = useCallback((down: boolean) => {
    fireRight.current = down
    emit()
  }, [emit])

  // ── Clavier (web) : ZQSD / WASD / flèches + espace ──
  useEffect(() => {
    if (Platform.OS !== 'web') return

    const pressed = new Set<string>()

    const refresh = () => {
      const left  = pressed.has('arrowleft')  || pressed.has('a') || pressed.has('q')
      const right = pressed.has('arrowright') || pressed.has('d')
      const up    = pressed.has('arrowup')    || pressed.has('w') || pressed.has('z')
      const down  = pressed.has('arrowdown')  || pressed.has('s')

      let x = (right ? 1 : 0) - (left ? 1 : 0)
      let y = (down ? 1 : 0) - (up ? 1 : 0)
      const len = Math.hypot(x, y)
      if (len > 1) {
        x /= len
        y /= len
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

  // Rien tant que la taille de l'écran n'est pas connue
  if (width === 0 || height === 0) return null

  const margin = 24
  const fireBottom = Math.max(insets.bottom, 12) + margin

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {/* Zones des joysticks : moitié gauche = déplacement, moitié droite = visée */}
      <StickZone
        left={0}
        width={width / 2}
        height={height}
        colors={[COLORS.orange, COLORS.gold]}
        onVector={onMoveVector}
        onTouch={onTouch}
      />
      <StickZone
        left={width / 2}
        width={width / 2}
        height={height}
        colors={[COLORS.red, COLORS.orange]}
        onVector={onAimVector}
        onTouch={onTouch}
      />

      {/* Boutons FEU : un de chaque côté, au-dessus des zones */}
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
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    backgroundColor: 'rgba(255,255,255,0.05)',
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

  fire: {
    position: 'absolute',
    width: FIRE_SIZE,
    height: FIRE_SIZE,
    borderRadius: FIRE_SIZE / 2,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  fireFill: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fireRing: {
    position: 'absolute',
    width: FIRE_SIZE - 26,
    height: FIRE_SIZE - 26,
    borderRadius: (FIRE_SIZE - 26) / 2,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.45)',
  },
  fireText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
})
