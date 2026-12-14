// =====================================================
// TAB 1 — TIR 2D MULTIJOUEUR (temps réel) — components/tabs/tabs1.tsx
//
// Étape actuelle : un grand espace rectangle où les joueurs du run se
// retrouvent et se déplacent dans toutes les directions avec un joystick
// analogique. Rien d'autre pour le moment.
//
// Principe : le serveur est l'unique autorité (voir src/handlers/tabs1.ts
// côté backend). Ce composant n'envoie que l'INTENTION du joueur
// (direction analogique) et affiche l'état reçu du serveur.
//
// Joystick flottant : il apparaît là où le doigt se pose, n'importe où sur
// l'écran, et disparaît au relâchement.
// =====================================================

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  LayoutChangeEvent,
  PanResponder,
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
  useSharedValue,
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

const PLAYER_RADIUS     = 20      // doit correspondre au serveur (tabs1.ts)
const SMOOTH_MS         = 70      // lissage entre deux états reçus du serveur
const GRID_STEP         = 200     // espacement de la grille (unités du monde)
const JOY_RADIUS        = 60      // rayon du joystick (dp)
const JOY_DEADZONE      = 0.08
const INPUT_INTERVAL_MS = 50      // au plus un envoi toutes les 50 ms
const HINT_MS           = 5000

// ── Types ─────────────────────────────────────────────
type Status = 'connecting' | 'playing' | 'error' | 'closed'

type World = { width: number; height: number }

type NetPlayer = { id: number; name: string; x: number; y: number }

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

// ── Un joueur dans le monde ───────────────────────────
const PlayerDot = memo(function PlayerDot({
  x,
  y,
  name,
  isMe,
}: {
  x: number
  y: number
  name: string
  isMe: boolean
}) {
  const px = useSharedValue(x)
  const py = useSharedValue(y)

  useEffect(() => {
    px.value = withTiming(x, { duration: SMOOTH_MS, easing: Easing.linear })
    py.value = withTiming(y, { duration: SMOOTH_MS, easing: Easing.linear })
  }, [x, y, px, py])

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: px.value - PLAYER_RADIUS },
      { translateY: py.value - PLAYER_RADIUS },
    ],
  }))

  return (
    <Animated.View style={[styles.playerWrap, style]}>
      <Text style={[styles.playerName, isMe && styles.playerNameMe]} numberOfLines={1}>
        {name}
      </Text>
      <LinearGradient
        colors={isMe ? [COLORS.orange, COLORS.gold] : [COLORS.red, '#8B1E3F']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.playerBody}
      />
    </Animated.View>
  )
})

// ── Carte : fond, grille et bordure (ne change jamais) ──
const Arena = memo(function Arena({ world }: { world: World }) {
  const lines = useMemo(() => {
    const vertical: number[] = []
    const horizontal: number[] = []
    for (let x = GRID_STEP; x < world.width; x += GRID_STEP) vertical.push(x)
    for (let y = GRID_STEP; y < world.height; y += GRID_STEP) horizontal.push(y)
    return { vertical, horizontal }
  }, [world.width, world.height])

  return (
    <>
      <LinearGradient
        colors={['#14101F', '#0C0A14', '#1A0F18']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {lines.vertical.map((x) => (
        <View key={`v${x}`} style={[styles.gridV, { left: x, height: world.height }]} />
      ))}
      {lines.horizontal.map((y) => (
        <View key={`h${y}`} style={[styles.gridH, { top: y, width: world.width }]} />
      ))}
      <View pointerEvents="none" style={[styles.border, { width: world.width, height: world.height }]} />
    </>
  )
})

// ── Composant ─────────────────────────────────────────
export default function Tabs1({ runId, runName, stakePoints, onClose }: TabProps) {
  const insets = useSafeAreaInsets()

  const [status, setStatus]   = useState<Status>('connecting')
  const [message, setMessage] = useState<string | null>(null)
  const [world, setWorld]     = useState<World | null>(null)
  const [players, setPlayers] = useState<NetPlayer[]>([])
  const [meId, setMeId]       = useState<number | null>(null)
  const [view, setView]       = useState({ w: 0, h: 0 })
  const [showHint, setShowHint] = useState(false)

  const socketRef    = useRef<WebSocket | null>(null)
  const attemptRef   = useRef(0)          // ignore les événements des anciennes connexions
  const refreshedRef = useRef(false)      // un seul renouvellement de token par tentative
  const lastSentRef  = useRef({ t: 0 })
  const timerRef     = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cameraInitRef = useRef(false)

  // Caméra (suit le joueur) et joystick flottant
  const camX      = useSharedValue(0)
  const camY      = useSharedValue(0)
  const baseX     = useSharedValue(0)
  const baseY     = useSharedValue(0)
  const thumbX    = useSharedValue(0)
  const thumbY    = useSharedValue(0)
  const joyOpacity = useSharedValue(0)

  // ── Connexion au serveur ────────────────────────────
  const connect = useCallback(async () => {
    const attempt = ++attemptRef.current

    setStatus('connecting')
    setMessage(null)
    setPlayers([])
    setMeId(null)
    setWorld(null)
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
          setWorld(msg.world)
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
      setStatus((prev) => {
        if (prev === 'error' || prev === 'closed') return prev
        return 'closed'
      })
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

  // ── Envoi de l'intention de déplacement ─────────────
  const flush = useCallback((dx: number, dy: number) => {
    const ws = socketRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    ws.send(
      JSON.stringify({
        type: 'input',
        dx: Math.round(dx * 100) / 100,
        dy: Math.round(dy * 100) / 100,
      })
    )
    lastSentRef.current.t = Date.now()
  }, [])

  // Au plus un envoi toutes les 50 ms ; le dernier état est toujours envoyé
  const sendInput = useCallback(
    (dx: number, dy: number, force = false) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      const wait = INPUT_INTERVAL_MS - (Date.now() - lastSentRef.current.t)
      if (force || wait <= 0) {
        flush(dx, dy)
        return
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        flush(dx, dy)
      }, wait)
    },
    [flush]
  )

  // ── Joystick flottant (PanResponder, sans dépendance) ──
  const panResponder = useMemo(() => {
    const release = () => {
      joyOpacity.value = withTiming(0, { duration: 150 })
      thumbX.value = withTiming(0, { duration: 100 })
      thumbY.value = withTiming(0, { duration: 100 })
      sendInput(0, 0, true)
    }

    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,

      onPanResponderGrant: (evt) => {
        baseX.value = evt.nativeEvent.locationX
        baseY.value = evt.nativeEvent.locationY
        thumbX.value = 0
        thumbY.value = 0
        joyOpacity.value = withTiming(1, { duration: 120 })
        setShowHint(false)
      },

      onPanResponderMove: (_evt, g) => {
        // g.dx / g.dy : déplacement du doigt depuis le début du geste
        let dx = g.dx
        let dy = g.dy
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
        sendInput(vx, vy)
      },

      onPanResponderRelease: release,
      onPanResponderTerminate: release,
    })
  }, [baseX, baseY, thumbX, thumbY, joyOpacity, sendInput])

  const joyBaseStyle = useAnimatedStyle(() => ({
    opacity: joyOpacity.value,
    transform: [
      { translateX: baseX.value - JOY_RADIUS },
      { translateY: baseY.value - JOY_RADIUS },
    ],
  }))

  const joyThumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: thumbX.value }, { translateY: thumbY.value }],
  }))

  // ── Caméra : centrée sur le joueur ──────────────────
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

  const playing = status === 'playing' && world !== null

  return (
    <View style={styles.root} onLayout={onLayout}>
      {/* ── Le monde ──────────────────────────────── */}
      {playing && world ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.world, { width: world.width, height: world.height }, worldStyle]}
        >
          <Arena world={world} />
          {players.map((p) => (
            <PlayerDot key={p.id} x={p.x} y={p.y} name={p.name} isMe={p.id === meId} />
          ))}
        </Animated.View>
      ) : null}

      {/* ── Zone tactile du joystick (tout l'écran) ── */}
      {playing ? <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers} /> : null}

      {/* ── Joystick flottant ─────────────────────── */}
      {playing ? (
        <Animated.View pointerEvents="none" style={[styles.joyBase, joyBaseStyle]}>
          <Animated.View style={[styles.joyThumbWrap, joyThumbStyle]}>
            <LinearGradient
              colors={[COLORS.orange, COLORS.gold]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.joyThumb}
            />
          </Animated.View>
        </Animated.View>
      ) : null}

      {/* ── Conseil d'utilisation ─────────────────── */}
      {playing && showHint ? (
        <Animated.View
          entering={FadeIn.duration(300)}
          exiting={FadeOut.duration(300)}
          pointerEvents="none"
          style={styles.hintWrap}
        >
          <Text style={styles.hintText}>Touche l’écran et glisse pour te déplacer</Text>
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
  },
  gridV: {
    position: 'absolute',
    top: 0,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: 'rgba(255,255,255,0.07)',
  },
  gridH: {
    position: 'absolute',
    left: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.07)',
  },
  border: {
    position: 'absolute',
    left: 0,
    top: 0,
    borderWidth: 3,
    borderColor: COLORS.orange,
  },

  // Joueurs
  playerWrap: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: PLAYER_RADIUS * 2,
    height: PLAYER_RADIUS * 2,
  },
  playerBody: {
    width: PLAYER_RADIUS * 2,
    height: PLAYER_RADIUS * 2,
    borderRadius: PLAYER_RADIUS,
  },
  playerName: {
    position: 'absolute',
    top: -22,
    left: -40,
    width: PLAYER_RADIUS * 2 + 80,
    textAlign: 'center',
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  playerNameMe: {
    color: COLORS.gold,
  },

  // Joystick flottant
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
    fontWeight: '700',
    textAlign: 'center',
    opacity: 0.85,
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
})
