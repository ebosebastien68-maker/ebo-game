// =====================================================
// ÉCRAN CONNEXION / INSCRIPTION — app/login.tsx (Expo Router)
// Dépendances déjà présentes : react-native-reanimated,
// expo-linear-gradient, expo-router, react-native-safe-area-context
// Toute la logique (fetch, validation, session) est ici.
// lib/api.ts ne contient que l'URL du backend (API_BASE_URL).
// =====================================================

import React, { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
} from 'react-native'
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  LinearTransition,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import { LinearGradient } from 'expo-linear-gradient'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { API_BASE_URL } from '../lib/api'
import { loadSession, setSession } from '../lib/session'

// ── Réglages ──────────────────────────────────────────
const HOME_ROUTE = '/home' // route affichée après connexion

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

const EMAIL_REGEX    = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USERNAME_REGEX = /^[A-Za-z0-9_]{3,20}$/

type Mode = 'login' | 'register'
type UsernameState = 'idle' | 'checking' | 'available' | 'taken' | 'invalid'

// ── Types des réponses du backend (route /login) ──────
type Session = {
  access_token:  string
  refresh_token: string
  expires_at?:   number
}

type AuthUser = {
  id:     string
  email?: string
}

type Profile = {
  username:       string
  role:           'user' | 'supreme'
  active_points:  number
  passive_points: number
}

type LoginResponse = {
  success: true
  session: Session
  user:    AuthUser
  profile: Profile
}

type RegisterResponse =
  | LoginResponse
  | { success: true; needs_confirmation: true }

type ApiResult<T> =
  | { ok: true;  data: T }
  | { ok: false; status: number; error: string }

// 30 s : le premier appel peut être lent si Render "réveille" le serveur
const TIMEOUT_MS = 30_000

// ── Appel de la route /login ──────────────────────────
async function callLogin<T>(body: Record<string, unknown>): Promise<ApiResult<T>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

  try {
    const res = await fetch(`${API_BASE_URL}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    let json: any = null
    try {
      json = await res.json()
    } catch {
      json = null
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: json?.error ?? 'Une erreur est survenue',
      }
    }

    return { ok: true, data: json as T }
  } catch (e: any) {
    return {
      ok: false,
      status: 0,
      error:
        e?.name === 'AbortError'
          ? 'Le serveur met trop de temps à répondre'
          : 'Connexion impossible. Vérifie ton réseau.',
    }
  } finally {
    clearTimeout(timer)
  }
}

// Enregistre la session dans AsyncStorage (lib/session.ts)
async function saveSession(auth: LoginResponse): Promise<void> {
  await setSession(auth.session)
}

async function checkUsernameRequest(username: string) {
  return callLogin<{ success: true; available: boolean }>({
    action: 'check_username',
    username,
  })
}

async function loginRequest(email: string, password: string) {
  const r = await callLogin<LoginResponse>({ action: 'login', email, password })
  if (r.ok) await saveSession(r.data)
  return r
}

async function registerRequest(username: string, email: string, password: string) {
  const r = await callLogin<RegisterResponse>({
    action: 'register',
    username,
    email,
    password,
  })
  if (r.ok && 'session' in r.data) await saveSession(r.data)
  return r
}

// ── Champ à trait fin ─────────────────────────────────
type FieldProps = TextInputProps & {
  label: string
  inputRef?: React.Ref<TextInput>
  hint?: string
  hintColor?: string
}

function Field({ label, inputRef, hint, hintColor, onFocus, onBlur, ...rest }: FieldProps) {
  const focus = useSharedValue(0)

  const lineStyle = useAnimatedStyle(() => ({
    borderBottomColor: interpolateColor(focus.value, [0, 1], [COLORS.line, COLORS.orange]),
  }))

  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Animated.View style={[styles.inputLine, lineStyle]}>
        <TextInput
          ref={inputRef}
          placeholderTextColor="rgba(244,239,230,0.3)"
          selectionColor={COLORS.orange}
          style={styles.input}
          onFocus={(e) => {
            focus.value = withTiming(1, { duration: 200 })
            onFocus?.(e)
          }}
          onBlur={(e) => {
            focus.value = withTiming(0, { duration: 200 })
            onBlur?.(e)
          }}
          {...rest}
        />
      </Animated.View>
      {hint ? (
        <Text style={[styles.hint, { color: hintColor ?? COLORS.muted }]}>{hint}</Text>
      ) : null}
    </View>
  )
}

// ── Bouton principal avec halo pulsant ────────────────
function SubmitButton({
  label,
  loading,
  onPress,
}: {
  label: string
  loading: boolean
  onPress: () => void
}) {
  const glow = useSharedValue(0.4)

  useEffect(() => {
    glow.value = withRepeat(
      withSequence(
        withTiming(1,   { duration: 1200, easing: Easing.inOut(Easing.quad) }),
        withTiming(0.4, { duration: 1200, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    )
  }, [glow])

  const glowStyle = useAnimatedStyle(() => ({
    opacity: glow.value,
    transform: [{ scale: 0.97 + glow.value * 0.06 }],
  }))

  return (
    <View style={styles.ctaWrap}>
      <Animated.View style={[styles.ctaGlow, glowStyle]}>
        <LinearGradient
          colors={[COLORS.red, COLORS.orange]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.ctaGlowFill}
        />
      </Animated.View>
      <Pressable onPress={onPress} disabled={loading}>
        <LinearGradient
          colors={[COLORS.red, COLORS.orange]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.ctaButton, loading && styles.ctaButtonLoading]}
        >
          {loading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.ctaText}>{label}</Text>
          )}
        </LinearGradient>
      </Pressable>
    </View>
  )
}

// ── Écran ─────────────────────────────────────────────
export default function LoginScreen() {
  const insets = useSafeAreaInsets()
  const router = useRouter()

  const [mode, setMode]         = useState<Mode>('login')
  const [username, setUsername] = useState('')
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd]   = useState(false)
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState<string | null>(null)
  const [info, setInfo]         = useState<string | null>(null)
  const [usernameState, setUsernameState] = useState<UsernameState>('idle')

  const usernameRef = useRef<TextInput>(null)
  const emailRef    = useRef<TextInput>(null)
  const passwordRef = useRef<TextInput>(null)

  // Animations
  const float = useSharedValue(0)
  const tab   = useSharedValue(0)
  const shake = useSharedValue(0)

  useEffect(() => {
    float.value = withRepeat(
      withSequence(
        withTiming(-8, { duration: 1800, easing: Easing.inOut(Easing.quad) }),
        withTiming(0,  { duration: 1800, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    )
  }, [float])

  useEffect(() => {
    tab.value = withTiming(mode === 'login' ? 0 : 1, {
      duration: 280,
      easing: Easing.out(Easing.cubic),
    })
  }, [mode, tab])

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: float.value }],
  }))

  const indicatorStyle = useAnimatedStyle(() => ({
    left: `${tab.value * 50}%`,
  }))

  const shakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shake.value }],
  }))

  // Déjà connecté (session retrouvée dans AsyncStorage) → direct au home
  useEffect(() => {
    let active = true
    loadSession().then((session) => {
      if (active && session) router.replace(HOME_ROUTE as any)
    })
    return () => {
      active = false
    }
  }, [router])

  // Vérification du pseudo en direct (inscription uniquement)
  useEffect(() => {
    if (mode !== 'register') return

    const u = username.trim()
    if (!u) {
      setUsernameState('idle')
      return
    }
    if (!USERNAME_REGEX.test(u)) {
      setUsernameState('invalid')
      return
    }

    setUsernameState('checking')
    let cancelled = false

    const timer = setTimeout(async () => {
      const r = await checkUsernameRequest(u)
      if (cancelled) return
      if (r.ok) setUsernameState(r.data.available ? 'available' : 'taken')
      else setUsernameState('idle')
    }, 500)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [username, mode])

  const fail = (message: string) => {
    setError(message)
    shake.value = withSequence(
      withTiming(-8, { duration: 60 }),
      withRepeat(withTiming(8, { duration: 110 }), 3, true),
      withTiming(0, { duration: 60 })
    )
  }

  const switchMode = (next: Mode) => {
    if (next === mode || loading) return
    setMode(next)
    setError(null)
    setInfo(null)
  }

  const submit = async () => {
    if (loading) return
    setError(null)
    setInfo(null)

    const cleanEmail = email.trim().toLowerCase()
    const cleanUser  = username.trim()

    if (mode === 'register' && !USERNAME_REGEX.test(cleanUser)) {
      return fail('Pseudo invalide : 3 à 20 caractères, lettres, chiffres et _')
    }
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return fail('Email invalide')
    }
    if (mode === 'register' && (password.length < 8 || password.length > 72)) {
      return fail('Le mot de passe doit contenir entre 8 et 72 caractères')
    }
    if (mode === 'login' && !password) {
      return fail('Mot de passe requis')
    }
    if (mode === 'register' && usernameState === 'taken') {
      return fail('Ce pseudo est déjà pris')
    }

    setLoading(true)

    if (mode === 'login') {
      const r = await loginRequest(cleanEmail, password)
      setLoading(false)
      if (!r.ok) return fail(r.error)
      router.replace(HOME_ROUTE as any)
      return
    }

    const r = await registerRequest(cleanUser, cleanEmail, password)
    setLoading(false)
    if (!r.ok) return fail(r.error)

    if ('needs_confirmation' in r.data) {
      setInfo('Compte créé. Vérifie ta boîte mail pour confirmer ton adresse, puis connecte-toi.')
      setMode('login')
      return
    }

    router.replace(HOME_ROUTE as any)
  }

  const goBack = () => {
    if (router.canGoBack()) router.back()
  }

  // Textes du pseudo
  const usernameHint =
    usernameState === 'checking'  ? 'Vérification…' :
    usernameState === 'available' ? 'Pseudo disponible' :
    usernameState === 'taken'     ? 'Ce pseudo est déjà pris' :
    usernameState === 'invalid'   ? '3 à 20 caractères : lettres, chiffres, _' :
    undefined

  const usernameHintColor =
    usernameState === 'available' ? COLORS.ok :
    usernameState === 'taken' || usernameState === 'invalid' ? COLORS.error :
    COLORS.muted

  const isLogin = mode === 'login'

  return (
    <View style={styles.root}>
      <Animated.ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingBottom: insets.bottom + 48,
        }}
      >
        {/* ── Retour ─────────────────────────────── */}
        <Pressable onPress={goBack} style={styles.back}>
          <Text style={styles.backText}>← Retour</Text>
        </Pressable>

        {/* ── En-tête ────────────────────────────── */}
        <View style={styles.header}>
          <Animated.View entering={FadeIn.duration(700)} style={[styles.emblemWrap, floatStyle]}>
            <LinearGradient
              colors={[COLORS.red, COLORS.orange, COLORS.gold]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.emblemRing}
            >
              <View style={styles.emblemInner}>
                <Text style={styles.emblemEmoji}>⚔️</Text>
              </View>
            </LinearGradient>
          </Animated.View>

          <Animated.Text
            key={mode + '-title'}
            entering={FadeInDown.duration(450)}
            style={styles.title}
          >
            {isLogin ? 'Reviens au combat.' : 'Rejoins l’arène.'}
          </Animated.Text>

          <Animated.Text
            key={mode + '-sub'}
            entering={FadeInDown.delay(100).duration(450)}
            style={styles.subtitle}
          >
            {isLogin
              ? 'Connecte-toi pour retrouver tes points et tes batailles.'
              : 'Crée ton guerrier et commence à gagner des points.'}
          </Animated.Text>
        </View>

        {/* ── Onglets ────────────────────────────── */}
        <View style={styles.tabs}>
          <Pressable style={styles.tab} onPress={() => switchMode('login')}>
            <Text style={[styles.tabText, isLogin && styles.tabTextActive]}>Connexion</Text>
          </Pressable>
          <Pressable style={styles.tab} onPress={() => switchMode('register')}>
            <Text style={[styles.tabText, !isLogin && styles.tabTextActive]}>Inscription</Text>
          </Pressable>
          <Animated.View style={[styles.indicator, indicatorStyle]}>
            <LinearGradient
              colors={[COLORS.red, COLORS.orange, COLORS.gold]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.indicatorFill}
            />
          </Animated.View>
        </View>

        {/* ── Formulaire ─────────────────────────── */}
        <Animated.View style={[styles.form, shakeStyle]}>
          <Animated.View layout={LinearTransition.duration(260)}>
            {!isLogin && (
              <Animated.View entering={FadeInDown.duration(300)} exiting={FadeOut.duration(150)}>
                <Field
                  label="PSEUDO"
                  inputRef={usernameRef}
                  value={username}
                  onChangeText={setUsername}
                  placeholder="Ton nom de guerrier"
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={20}
                  returnKeyType="next"
                  onSubmitEditing={() => emailRef.current?.focus()}
                  hint={usernameHint}
                  hintColor={usernameHintColor}
                />
              </Animated.View>
            )}

            <Field
              label="EMAIL"
              inputRef={emailRef}
              value={email}
              onChangeText={setEmail}
              placeholder="ton@email.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />

            <Field
              label="MOT DE PASSE"
              inputRef={passwordRef}
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              secureTextEntry={!showPwd}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={isLogin ? 'current-password' : 'new-password'}
              textContentType={isLogin ? 'password' : 'newPassword'}
              returnKeyType="go"
              onSubmitEditing={submit}
              hint={!isLogin ? '8 caractères minimum' : undefined}
            />

            <Pressable onPress={() => setShowPwd((v) => !v)} style={styles.toggle}>
              <Text style={styles.toggleText}>{showPwd ? 'Masquer' : 'Afficher'}</Text>
            </Pressable>
          </Animated.View>

          {error ? (
            <Animated.Text entering={FadeIn.duration(250)} style={styles.error}>
              {error}
            </Animated.Text>
          ) : null}

          {info ? (
            <Animated.Text entering={FadeIn.duration(250)} style={styles.info}>
              {info}
            </Animated.Text>
          ) : null}

          <SubmitButton
            label={isLogin ? 'Entrer dans l’arène' : 'Créer mon guerrier'}
            loading={loading}
            onPress={submit}
          />
        </Animated.View>

        {/* ── Bascule ────────────────────────────── */}
        <View style={styles.switchBand}>
          <Text style={styles.switchText}>
            {isLogin ? 'Pas encore de compte ?' : 'Déjà un compte ?'}
          </Text>
          <Pressable onPress={() => switchMode(isLogin ? 'register' : 'login')}>
            <Text style={styles.switchLink}>
              {isLogin ? 'Créer un guerrier' : 'Me connecter'}
            </Text>
          </Pressable>
        </View>
      </Animated.ScrollView>
    </View>
  )
}

// ── Styles ────────────────────────────────────────────
const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },

  back: {
    alignSelf: 'flex-start',
    paddingHorizontal: 24,
    paddingVertical: 8,
  },
  backText: {
    color: COLORS.muted,
    fontSize: 15,
    fontWeight: '600',
  },

  // En-tête
  header: {
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 32,
    alignItems: 'center',
  },
  emblemWrap: {
    marginBottom: 20,
  },
  emblemRing: {
    padding: 3,
    borderRadius: 999,
  },
  emblemInner: {
    padding: 18,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
  },
  emblemEmoji: {
    width: 44,
    fontSize: 36,
    lineHeight: 44,
    textAlign: 'center',
  },
  title: {
    color: COLORS.text,
    fontSize: 30,
    lineHeight: 38,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 10,
  },
  subtitle: {
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },

  // Onglets
  tabs: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
  },
  tab: {
    width: '50%',
    paddingVertical: 16,
    alignItems: 'center',
  },
  tabText: {
    color: COLORS.muted,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  tabTextActive: {
    color: COLORS.text,
  },
  indicator: {
    position: 'absolute',
    bottom: 0,
    width: '50%',
  },
  indicatorFill: {
    paddingVertical: 1,
  },

  // Formulaire
  form: {
    paddingHorizontal: 24,
    paddingTop: 28,
  },
  field: {
    marginBottom: 22,
  },
  fieldLabel: {
    color: COLORS.orange,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 2.5,
    marginBottom: 4,
  },
  inputLine: {
    borderBottomWidth: 1,
  },
  input: {
    color: COLORS.text,
    fontSize: 17,
    paddingVertical: 12,
    paddingHorizontal: 0,
  },
  hint: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 6,
  },
  toggle: {
    alignSelf: 'flex-end',
    paddingVertical: 4,
    marginBottom: 12,
  },
  toggleText: {
    color: COLORS.muted,
    fontSize: 13,
    fontWeight: '600',
  },
  error: {
    color: COLORS.error,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 16,
  },
  info: {
    color: COLORS.ok,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 16,
  },

  // Bouton
  ctaWrap: {
    alignSelf: 'stretch',
    padding: 6,
  },
  ctaGlow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 999,
  },
  ctaGlowFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 999,
  },
  ctaButton: {
    paddingVertical: 16,
    paddingHorizontal: 32,
    borderRadius: 999,
    alignItems: 'center',
  },
  ctaButtonLoading: {
    opacity: 0.8,
  },
  ctaText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.5,
  },

  // Bascule
  switchBand: {
    marginTop: 32,
    paddingHorizontal: 24,
    paddingTop: 24,
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  switchText: {
    color: COLORS.muted,
    fontSize: 15,
    marginBottom: 6,
  },
  switchLink: {
    color: COLORS.gold,
    fontSize: 16,
    fontWeight: '800',
    paddingVertical: 4,
  },
})
