// =====================================================
// ÉCRAN HOME — app/home.tsx (Expo Router)
// Dépendances déjà présentes : react-native-reanimated,
// expo-linear-gradient, expo-router, react-native-safe-area-context
// Appelle la route /home du backend :
//   get_home · get_session · join_session · enter_part · register_run
//   transfer_points (transfert libre entre points actifs et passifs)
// =====================================================

import React, { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  useAnimatedProps,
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
import RunDetails from '../components/RunDetails'
import { clearSession, getSession, loadSession, setSession, Session } from '../lib/session'

// ── Palette ───────────────────────────────────────────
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

const LOGIN_ROUTE = '/login'
const TIMEOUT_MS  = 30_000

// ── Types ─────────────────────────────────────────────
type Profile = {
  username:       string
  role:           'user' | 'supreme'
  active_points:  number
  passive_points: number
}

type StatusKind = 'draft' | 'open' | 'closed' | 'finished'

type SessionItem = {
  id:                    string
  name:                  string
  description:           string | null
  entry_points_required: number
  status:                StatusKind
  admitted:              boolean
}

type Transaction = {
  id:          string
  wallet_type: 'active' | 'passive'
  operation:   'credit' | 'debit'
  amount:      number
  reason:      string
  created_at:  string
}

type HomeData = {
  success:      true
  profile:      Profile
  sessions:     SessionItem[]
  transactions: Transaction[]
}

type RunDetail = {
  id:          string
  run_number:  number
  name:        string
  description: string | null
  stake_points: number
  status:      StatusKind
  my_status:   'registered' | 'playing' | 'completed' | 'eliminated' | null
  score:       number
  kills:       number
  deaths:      number
}

type PartDetail = {
  id:                    string
  part_number:           number
  name:                  string
  minimum_active_points: number
  status:                'locked' | 'open' | 'closed'
  my_status:             'pending' | 'eligible' | 'blocked' | 'admitted' | null
  runs:                  RunDetail[]
}

type DetailState =
  | { state: 'loading' }
  | { state: 'error'; error: string }
  | { state: 'ready'; parts: PartDetail[] }

type Message = { kind: 'ok' | 'error'; text: string }

type ApiResult<T> =
  | { ok: true;  data: T }
  | { ok: false; status: number; error: string }

// ── Appel backend ─────────────────────────────────────
async function request<T>(
  path: string,
  body: Record<string, unknown>,
  token?: string
): Promise<ApiResult<T>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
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
      return { ok: false, status: res.status, error: json?.error ?? 'Une erreur est survenue' }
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

// Renouvelle le token d'accès (le token Supabase expire après ~1 h)
async function refreshTokens(): Promise<string | null> {
  const s = getSession()
  if (!s) return null

  const r = await request<{ success: true; session: Session }>('/login', {
    action: 'refresh',
    refresh_token: s.refresh_token,
  })
  if (!r.ok) return null

  await setSession(r.data.session)
  return r.data.session.access_token
}

// ── Utilitaires d'affichage ───────────────────────────
function formatNumber(n: number): string {
  'worklet'
  const s = String(Math.max(0, Math.round(n)))
  let out = ''
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ' '
    out += s[i]
  }
  return out
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })
}

const STATUS_LABEL: Record<StatusKind, string> = {
  open:     'OUVERTE',
  closed:   'FERMÉE',
  finished: 'TERMINÉE',
  draft:    'BROUILLON',
}

const STATUS_COLOR: Record<StatusKind, string> = {
  open:     COLORS.ok,
  closed:   COLORS.orange,
  finished: COLORS.muted,
  draft:    COLORS.muted,
}

const STATUS_ORDER: Record<StatusKind, number> = {
  open: 0, closed: 1, finished: 2, draft: 3,
}

const PART_STATUS_LABEL: Record<PartDetail['status'], string> = {
  locked: 'VERROUILLÉE',
  open:   'OUVERTE',
  closed: 'FERMÉE',
}

const PART_STATUS_COLOR: Record<PartDetail['status'], string> = {
  locked: COLORS.muted,
  open:   COLORS.ok,
  closed: COLORS.orange,
}

const RUN_MY_LABEL: Record<NonNullable<RunDetail['my_status']>, string> = {
  registered: 'INSCRIT',
  playing:    'EN COURS',
  completed:  'TERMINÉ',
  eliminated: 'ÉLIMINÉ',
}

// ── Compteur animé ────────────────────────────────────
const AnimatedTextInput = Animated.createAnimatedComponent(TextInput)

function CountUp({ value, style }: { value: number; style: any }) {
  const v = useSharedValue(0)

  useEffect(() => {
    v.value = withTiming(value, { duration: 1300, easing: Easing.out(Easing.cubic) })
  }, [value, v])

  const animatedProps = useAnimatedProps(() => {
    return { text: formatNumber(v.value) } as any
  })

  return (
    <AnimatedTextInput
      editable={false}
      pointerEvents="none"
      underlineColorAndroid="transparent"
      defaultValue={formatNumber(value)}
      animatedProps={animatedProps}
      style={style}
    />
  )
}

// ── Bouton d'action compact ───────────────────────────
function ActionButton({
  label,
  onPress,
  disabled,
  danger,
  primary,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
  danger?: boolean
  primary?: boolean
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.actionButton,
        primary && styles.actionButtonPrimary,
        danger && styles.actionButtonDanger,
        disabled && styles.actionButtonDisabled,
      ]}
    >
      <Text
        style={[
          styles.actionText,
          primary && styles.actionTextPrimary,
          danger && styles.actionTextDanger,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  )
}

// ── Écran ─────────────────────────────────────────────
export default function HomeScreen() {
  const insets = useSafeAreaInsets()
  const router = useRouter()

  const [data, setData]             = useState<HomeData | null>(null)
  const [loading, setLoading]       = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError]           = useState<string | null>(null)

  // Parties / runs
  const [expanded, setExpanded]     = useState<string | null>(null)
  const [details, setDetails]       = useState<Record<string, DetailState>>({})
  const [busyKey, setBusyKey]       = useState<string | null>(null)
  const [confirmKey, setConfirmKey] = useState<string | null>(null)
  const [message, setMessage]       = useState<Message | null>(null)
  const [activeRunId, setActiveRunId] = useState<string | null>(null)

  // Transfert de points entre les deux soldes
  const [transferOpen, setTransferOpen]       = useState(false)
  const [direction, setDirection]             = useState<'passive_to_active' | 'active_to_passive'>('passive_to_active')
  const [amountText, setAmountText]           = useState('')
  const [amountFocused, setAmountFocused]     = useState(false)
  const [transferBusy, setTransferBusy]       = useState(false)
  const [transferMessage, setTransferMessage] = useState<Message | null>(null)

  // Animation de l'avatar
  const pulse = useSharedValue(0)

  useEffect(() => {
    pulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1600, easing: Easing.inOut(Easing.quad) }),
        withTiming(0, { duration: 1600, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    )
  }, [pulse])

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: 0.55 + pulse.value * 0.45,
    transform: [{ scale: 0.98 + pulse.value * 0.05 }],
  }))

  const goLogin = useCallback(async () => {
    await clearSession()
    router.replace(LOGIN_ROUTE as any)
  }, [router])

  // Requête authentifiée : token ajouté, un refresh puis un seul nouvel essai sur 401.
  // Renvoie null si la session est perdue (retour à la connexion déjà déclenché).
  const authed = useCallback(
    async function <T>(
      path: string,
      body: Record<string, unknown>
    ): Promise<ApiResult<T> | null> {
      const s = await loadSession()
      if (!s) {
        router.replace(LOGIN_ROUTE as any)
        return null
      }

      let r = await request<T>(path, body, s.access_token)

      if (!r.ok && r.status === 401) {
        const token = await refreshTokens()
        if (!token) {
          await goLogin()
          return null
        }
        r = await request<T>(path, body, token)
      }

      return r
    },
    [router, goLogin]
  )

  const load = useCallback(
    async (isRefresh: boolean) => {
      if (!isRefresh) setLoading(true)
      setError(null)

      const r = await authed<HomeData>('/home', { action: 'get_home' })
      if (!r) return

      if (r.ok) setData(r.data)
      else setError(r.error)

      setLoading(false)
      setRefreshing(false)
    },
    [authed]
  )

  useEffect(() => {
    load(false)
  }, [load])

  const onRefresh = () => {
    setRefreshing(true)
    setMessage(null)
    load(true)
    if (expanded) fetchDetail(expanded)
  }

  // Parties et runs d'une session (joueur admis)
  const fetchDetail = useCallback(
    async (sessionId: string) => {
      setDetails((prev) => ({ ...prev, [sessionId]: { state: 'loading' } }))

      const r = await authed<{ success: true; parts: PartDetail[] }>('/home', {
        action: 'get_session',
        session_id: sessionId,
      })
      if (!r) return

      setDetails((prev) => ({
        ...prev,
        [sessionId]: r.ok
          ? { state: 'ready', parts: r.data.parts }
          : { state: 'error', error: r.error },
      }))
    },
    [authed]
  )

  const toggleSession = (sessionId: string) => {
    setMessage(null)
    if (expanded === sessionId) {
      setExpanded(null)
      return
    }
    setExpanded(sessionId)
    fetchDetail(sessionId)
  }

  // S'inscrire à une session (débit des points actifs d'entrée)
  const joinSession = async (s: SessionItem) => {
    if (busyKey) return
    setMessage(null)

    // Une session payante demande une seconde pression de confirmation
    const key = `join:${s.id}`
    if (s.entry_points_required > 0 && confirmKey !== key) {
      setConfirmKey(key)
      return
    }
    setConfirmKey(null)

    setBusyKey(key)
    const r = await authed<{ success: true; charged: number }>('/home', {
      action: 'join_session',
      session_id: s.id,
    })
    setBusyKey(null)
    if (!r) return

    if (!r.ok) {
      setMessage({ kind: 'error', text: r.error })
      await load(true)
      return
    }

    setMessage({
      kind: 'ok',
      text:
        r.data.charged > 0
          ? `Inscription confirmée : ${formatNumber(r.data.charged)} points actifs débités.`
          : 'Inscription confirmée.',
    })
    await load(true)
    setExpanded(s.id)
    fetchDetail(s.id)
  }

  // Entrer dans une partie / s'inscrire à un run
  const playerAction = async (
    sessionId: string,
    key: string,
    body: Record<string, unknown>,
    okText: string
  ) => {
    if (busyKey) return
    setMessage(null)
    setBusyKey(key)

    const r = await authed<{ success: true }>('/home', body)
    setBusyKey(null)
    if (!r) return

    setMessage(r.ok ? { kind: 'ok', text: okText } : { kind: 'error', text: r.error })
    await fetchDetail(sessionId)
  }

  // Transfert libre entre points actifs et passifs (1 pour 1, sans frais)
  const transferPoints = async () => {
    if (transferBusy || !data) return
    setTransferMessage(null)

    const from      = direction === 'passive_to_active' ? 'passive' : 'active'
    const amount    = Number(amountText)
    const available = from === 'passive' ? data.profile.passive_points : data.profile.active_points

    if (!amountText || !Number.isSafeInteger(amount) || amount <= 0) {
      setTransferMessage({ kind: 'error', text: 'Saisis un montant valide' })
      return
    }
    if (amount > available) {
      setTransferMessage({
        kind: 'error',
        text: `Solde insuffisant : ${formatNumber(available)} points disponibles`,
      })
      return
    }

    setTransferBusy(true)
    const r = await authed<{ success: true; active_points: number; passive_points: number }>(
      '/home',
      { action: 'transfer_points', from, amount }
    )
    setTransferBusy(false)
    if (!r) return

    if (!r.ok) {
      setTransferMessage({ kind: 'error', text: r.error })
      await load(true)
      return
    }

    // Soldes mis à jour tout de suite, puis rechargement (historique des mouvements)
    setData((prev) =>
      prev
        ? {
            ...prev,
            profile: {
              ...prev.profile,
              active_points: r.data.active_points,
              passive_points: r.data.passive_points,
            },
          }
        : prev
    )
    setAmountText('')
    setTransferMessage({ kind: 'ok', text: `${formatNumber(amount)} points transférés.` })
    load(true)
  }

  const logout = async () => {
    const s = getSession()
    await clearSession()
    if (s) {
      // Invalidation côté serveur sans attendre la réponse
      void request('/login', { action: 'logout' }, s.access_token)
    }
    router.replace(LOGIN_ROUTE as any)
  }

  const profile   = data?.profile
  const isSupreme = profile?.role === 'supreme'
  const sessions  = data
    ? [...data.sessions].sort(
        (a, b) =>
          STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
          Number(b.admitted) - Number(a.admitted)
      )
    : []

  // Calculs du transfert
  const sourceWallet  = direction === 'passive_to_active' ? 'passive' : 'active'
  const sourceBalance = profile
    ? sourceWallet === 'passive' ? profile.passive_points : profile.active_points
    : 0
  const typedAmount   = Number(amountText || 0)
  const amountValid   = Number.isSafeInteger(typedAmount) && typedAmount > 0 && typedAmount <= sourceBalance
  const afterActive   = profile
    ? profile.active_points + (sourceWallet === 'passive' ? typedAmount : -typedAmount)
    : 0
  const afterPassive  = profile
    ? profile.passive_points + (sourceWallet === 'passive' ? -typedAmount : typedAmount)
    : 0

  // ── Détail d'une session : parties et runs ──────────
  const renderDetail = (s: SessionItem) => {
    const d = details[s.id]

    if (!d || d.state === 'loading') {
      return (
        <View style={styles.inlineState}>
          <ActivityIndicator color={COLORS.orange} />
        </View>
      )
    }

    if (d.state === 'error') {
      return (
        <View style={styles.inlineState}>
          <Text style={styles.errorText}>{d.error}</Text>
          <Pressable onPress={() => fetchDetail(s.id)} style={styles.retry}>
            <Text style={styles.retryText}>Réessayer</Text>
          </Pressable>
        </View>
      )
    }

    if (d.parts.length === 0) {
      return <Text style={[styles.subText, styles.detailTop]}>Aucune partie pour le moment.</Text>
    }

    return (
      <Animated.View entering={FadeIn.duration(250)}>
        {d.parts.map((p) => {
          const entered = p.my_status === 'admitted'
          const canEnter = p.status === 'open' && !entered && s.status === 'open'
          const partKey  = `part:${p.id}`

          return (
            <View key={p.id} style={styles.subBlock}>
              <Text style={[styles.subMeta, { color: PART_STATUS_COLOR[p.status] }]}>
                PARTIE {p.part_number} · {PART_STATUS_LABEL[p.status]}
              </Text>
              <Text style={styles.subTitle}>{p.name}</Text>
              <Text style={styles.subText}>
                {p.minimum_active_points > 0
                  ? `Minimum : ${formatNumber(p.minimum_active_points)} points actifs`
                  : 'Aucun minimum de points'}
              </Text>

              {entered ? <Text style={styles.myOk}>● Tu es dans cette partie</Text> : null}
              {p.my_status === 'blocked' ? (
                <Text style={styles.myBlocked}>● Accès refusé : points actifs insuffisants</Text>
              ) : null}

              {canEnter ? (
                <View style={styles.actions}>
                  <ActionButton
                    primary
                    label={p.my_status === 'blocked' ? 'Réessayer d’entrer' : 'Entrer'}
                    disabled={busyKey === partKey}
                    onPress={() =>
                      playerAction(
                        s.id,
                        partKey,
                        { action: 'enter_part', part_id: p.id },
                        'Tu es entré dans la partie.'
                      )
                    }
                  />
                  {busyKey === partKey ? (
                    <ActivityIndicator color={COLORS.orange} style={styles.actionSpinner} />
                  ) : null}
                </View>
              ) : null}

              {/* Runs */}
              {p.status !== 'locked' && p.runs.length === 0 ? (
                <Text style={[styles.subText, styles.noRun]}>Aucun run pour le moment.</Text>
              ) : null}

              {p.runs.map((r) => {
                const runKey = `run:${r.id}`
                const canRegister = r.status === 'open' && entered && r.my_status === null

                return (
                  <Pressable
                    key={r.id}
                    onPress={() => setActiveRunId(r.id)}
                    style={styles.runBlock}
                  >
                    <Text style={[styles.subMeta, { color: STATUS_COLOR[r.status] }]}>
                      RUN {r.run_number} · {STATUS_LABEL[r.status]}
                    </Text>
                    <Text style={styles.subTitle}>{r.name}</Text>
                    {r.description ? <Text style={styles.subText}>{r.description}</Text> : null}
                    <Text style={styles.runStake}>
                      Points en jeu : {formatNumber(r.stake_points)}
                    </Text>

                    {r.my_status ? (
                      <Text style={styles.myOk}>● {RUN_MY_LABEL[r.my_status]}</Text>
                    ) : null}

                    {r.my_status && r.my_status !== 'registered' ? (
                      <Text style={styles.subText}>
                        Score : {formatNumber(r.score)}   ·   Kills : {r.kills}   ·   Deaths : {r.deaths}
                      </Text>
                    ) : null}

                    {canRegister ? (
                      <View style={styles.actions}>
                        <ActionButton
                          primary
                          label="S’inscrire au run"
                          disabled={busyKey === runKey}
                          onPress={() =>
                            playerAction(
                              s.id,
                              runKey,
                              { action: 'register_run', run_id: r.id },
                              'Inscription au run confirmée.'
                            )
                          }
                        />
                        {busyKey === runKey ? (
                          <ActivityIndicator color={COLORS.orange} style={styles.actionSpinner} />
                        ) : null}
                      </View>
                    ) : null}

                    {r.status === 'open' && !entered && r.my_status === null ? (
                      <Text style={[styles.subText, styles.hint]}>
                        Entre dans la partie pour t’inscrire à ce run.
                      </Text>
                    ) : null}

                    <Text style={styles.openRun}>Ouvrir le run ›</Text>
                  </Pressable>
                )
              })}
            </View>
          )
        })}
      </Animated.View>
    )
  }

  return (
    <View style={styles.root}>
      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={COLORS.orange}
            colors={[COLORS.orange]}
            progressBackgroundColor={COLORS.bg}
          />
        }
        contentContainerStyle={{
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 48,
        }}
      >
        {/* ── Chargement initial ─────────────────── */}
        {loading && !data ? (
          <Animated.View entering={FadeIn.duration(300)} style={styles.stateBand}>
            <ActivityIndicator color={COLORS.orange} size="large" />
            <Text style={styles.stateText}>Chargement de ton arène…</Text>
          </Animated.View>
        ) : null}

        {/* ── Erreur ─────────────────────────────── */}
        {!loading && error && !data ? (
          <Animated.View entering={FadeIn.duration(300)} style={styles.stateBand}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => load(false)} style={styles.retry}>
              <Text style={styles.retryText}>Réessayer</Text>
            </Pressable>
          </Animated.View>
        ) : null}

        {profile ? (
          <>
            {/* ── En-tête ────────────────────────── */}
            <Animated.View entering={FadeInDown.duration(600)} style={styles.header}>
              <Animated.View style={[styles.avatarWrap, pulseStyle]}>
                <LinearGradient
                  colors={[COLORS.red, COLORS.orange, COLORS.gold]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.avatarRing}
                >
                  <View style={styles.avatarInner}>
                    <Text style={styles.avatarLetter}>
                      {profile.username.charAt(0).toUpperCase()}
                    </Text>
                  </View>
                </LinearGradient>
              </Animated.View>

              <Text style={styles.eyebrow}>BON RETOUR</Text>
              <Text style={styles.username}>{profile.username}</Text>

              {isSupreme ? (
                <LinearGradient
                  colors={[COLORS.red, COLORS.orange]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.badge}
                >
                  <Text style={styles.badgeTextOn}>SUPREME</Text>
                </LinearGradient>
              ) : (
                <View style={[styles.badge, styles.badgeOutline]}>
                  <Text style={styles.badgeText}>GUERRIER</Text>
                </View>
              )}
            </Animated.View>

            {/* ── Points ─────────────────────────── */}
            <Animated.View entering={FadeInDown.delay(150).duration(600)}>
              <LinearGradient
                colors={['rgba(229,56,59,0.26)', 'rgba(255,138,0,0.16)', 'rgba(255,209,102,0.08)']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.pointsBand}
              >
                <Text style={styles.sectionLabel}>POINTS ACTIFS</Text>
                <CountUp value={profile.active_points} style={styles.pointsBig} />

                <View style={styles.pointsDivider} />

                <Text style={styles.sectionLabel}>POINTS PASSIFS</Text>
                <CountUp value={profile.passive_points} style={styles.pointsSecondary} />

                <View style={styles.pointsDivider} />

                {!transferOpen ? (
                  <Pressable
                    onPress={() => {
                      setTransferOpen(true)
                      setTransferMessage(null)
                    }}
                    style={styles.transferToggle}
                  >
                    <Text style={styles.transferToggleText}>⇄   Transférer des points</Text>
                  </Pressable>
                ) : (
                  <Animated.View entering={FadeInDown.duration(250)}>
                    <Text style={styles.sectionLabel}>TRANSFÉRER</Text>

                    <View style={styles.actions}>
                      <ActionButton
                        primary={direction === 'passive_to_active'}
                        label="Passifs → Actifs"
                        onPress={() => {
                          setDirection('passive_to_active')
                          setTransferMessage(null)
                        }}
                      />
                      <ActionButton
                        primary={direction === 'active_to_passive'}
                        label="Actifs → Passifs"
                        onPress={() => {
                          setDirection('active_to_passive')
                          setTransferMessage(null)
                        }}
                      />
                    </View>

                    <View style={[styles.amountLine, amountFocused && styles.amountLineFocused]}>
                      <TextInput
                        value={amountText}
                        onChangeText={(t) => setAmountText(t.replace(/[^0-9]/g, '').slice(0, 12))}
                        placeholder="Montant à transférer"
                        placeholderTextColor="rgba(244,239,230,0.3)"
                        selectionColor={COLORS.orange}
                        keyboardType="number-pad"
                        style={styles.amountInput}
                        onFocus={() => setAmountFocused(true)}
                        onBlur={() => setAmountFocused(false)}
                      />
                    </View>

                    <Pressable
                      onPress={() => setAmountText(String(sourceBalance))}
                      disabled={sourceBalance <= 0}
                      style={styles.maxButton}
                    >
                      <Text style={styles.maxText}>
                        Tout transférer ({formatNumber(sourceBalance)})
                      </Text>
                    </Pressable>

                    {amountValid ? (
                      <Text style={styles.previewText}>
                        Après : {formatNumber(afterActive)} actifs   ·   {formatNumber(afterPassive)} passifs
                      </Text>
                    ) : null}

                    {transferMessage ? (
                      <Text style={transferMessage.kind === 'ok' ? styles.messageOk : styles.messageError}>
                        {transferMessage.text}
                      </Text>
                    ) : null}

                    <Pressable onPress={transferPoints} disabled={transferBusy}>
                      <LinearGradient
                        colors={[COLORS.red, COLORS.orange]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={[styles.transferButton, transferBusy && styles.actionButtonDisabled]}
                      >
                        {transferBusy ? (
                          <ActivityIndicator color="#FFFFFF" />
                        ) : (
                          <Text style={styles.transferButtonText}>Transférer</Text>
                        )}
                      </LinearGradient>
                    </Pressable>

                    <Pressable onPress={() => setTransferOpen(false)} style={styles.closeLink}>
                      <Text style={styles.closeLinkText}>Fermer</Text>
                    </Pressable>
                  </Animated.View>
                )}
              </LinearGradient>
            </Animated.View>

            {/* ── Sessions ───────────────────────── */}
            <Animated.View entering={FadeInDown.delay(300).duration(600)} style={styles.band}>
              <Text style={styles.sectionLabel}>SESSIONS DE JEU</Text>

              {message ? (
                <Animated.Text
                  entering={FadeIn.duration(250)}
                  style={message.kind === 'ok' ? styles.messageOk : styles.messageError}
                >
                  {message.text}
                </Animated.Text>
              ) : null}

              {sessions.length === 0 ? (
                <Text style={styles.emptyText}>Aucune session pour le moment.</Text>
              ) : (
                sessions.map((s) => {
                  const joinKey   = `join:${s.id}`
                  const confirming = confirmKey === joinKey
                  const isExpanded = expanded === s.id
                  const canJoin    = !s.admitted && s.status === 'open'

                  return (
                    <View key={s.id} style={styles.item}>
                      <Text style={styles.itemMeta}>
                        <Text style={{ color: STATUS_COLOR[s.status] }}>{STATUS_LABEL[s.status]}</Text>
                        {s.admitted ? <Text style={{ color: COLORS.gold }}>{'   ·   INSCRIT'}</Text> : null}
                      </Text>
                      <Text style={styles.itemTitle}>{s.name}</Text>
                      {s.description ? (
                        <Text style={styles.itemText} numberOfLines={isExpanded ? undefined : 2}>
                          {s.description}
                        </Text>
                      ) : null}
                      <Text style={styles.itemEntry}>
                        {s.entry_points_required > 0
                          ? `Entrée : ${formatNumber(s.entry_points_required)} points`
                          : 'Entrée gratuite'}
                      </Text>

                      <View style={styles.actions}>
                        {s.admitted ? (
                          <ActionButton
                            label={isExpanded ? 'Masquer les parties' : 'Voir les parties'}
                            onPress={() => toggleSession(s.id)}
                          />
                        ) : null}

                        {canJoin ? (
                          <ActionButton
                            primary={!confirming}
                            danger={confirming}
                            disabled={busyKey === joinKey}
                            label={
                              confirming
                                ? `Confirmer ? −${formatNumber(s.entry_points_required)} pts`
                                : s.entry_points_required > 0
                                  ? `S’inscrire · ${formatNumber(s.entry_points_required)} pts`
                                  : 'S’inscrire · gratuit'
                            }
                            onPress={() => joinSession(s)}
                          />
                        ) : null}

                        {confirming ? (
                          <ActionButton label="Annuler" onPress={() => setConfirmKey(null)} />
                        ) : null}

                        {busyKey === joinKey ? (
                          <ActivityIndicator color={COLORS.orange} style={styles.actionSpinner} />
                        ) : null}
                      </View>

                      {isExpanded && s.admitted ? renderDetail(s) : null}
                    </View>
                  )
                })
              )}
            </Animated.View>

            {/* ── Activité ───────────────────────── */}
            <Animated.View entering={FadeInDown.delay(450).duration(600)} style={styles.band}>
              <Text style={styles.sectionLabel}>DERNIERS MOUVEMENTS</Text>

              {data && data.transactions.length === 0 ? (
                <Text style={styles.emptyText}>Aucun mouvement de points.</Text>
              ) : (
                data?.transactions.map((t) => {
                  const credit = t.operation === 'credit'
                  return (
                    <View key={t.id} style={styles.item}>
                      <Text style={[styles.amount, { color: credit ? COLORS.ok : COLORS.error }]}>
                        {credit ? '+' : '−'}{formatNumber(t.amount)}
                      </Text>
                      <Text style={styles.itemText}>{t.reason}</Text>
                      <Text style={styles.itemMeta}>
                        {t.wallet_type === 'active' ? 'Points actifs' : 'Points passifs'}
                        {'   ·   '}
                        {formatDate(t.created_at)}
                      </Text>
                    </View>
                  )
                })
              )}
            </Animated.View>

            {/* ── Erreur de rafraîchissement ─────── */}
            {error ? <Text style={styles.inlineError}>{error}</Text> : null}

            {/* ── Déconnexion ────────────────────── */}
            <Animated.View entering={FadeIn.delay(600).duration(600)} style={styles.footer}>
              <Pressable onPress={logout} style={styles.logout}>
                <Text style={styles.logoutText}>Se déconnecter</Text>
              </Pressable>
            </Animated.View>
          </>
        ) : null}
      </Animated.ScrollView>

      {/* ── Écran du run (composant enfant) ───────── */}
      {activeRunId ? (
        <RunDetails
          runId={activeRunId}
          onClose={() => setActiveRunId(null)}
          onChanged={() => {
            if (expanded) fetchDetail(expanded)
          }}
        />
      ) : null}
    </View>
  )
}

// ── Styles ────────────────────────────────────────────
const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },

  // États
  stateBand: {
    paddingHorizontal: 24,
    paddingVertical: 96,
    alignItems: 'center',
  },
  stateText: {
    color: COLORS.muted,
    fontSize: 15,
    marginTop: 16,
  },
  inlineState: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  errorText: {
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
  inlineError: {
    color: COLORS.error,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    paddingHorizontal: 24,
    paddingTop: 24,
  },
  messageOk: {
    color: COLORS.ok,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    marginBottom: 12,
  },
  messageError: {
    color: COLORS.error,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    marginBottom: 12,
  },

  // En-tête
  header: {
    paddingHorizontal: 24,
    paddingBottom: 32,
    alignItems: 'flex-start',
  },
  avatarWrap: {
    marginBottom: 20,
  },
  avatarRing: {
    padding: 3,
    borderRadius: 999,
  },
  avatarInner: {
    padding: 16,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
  },
  avatarLetter: {
    width: 32,
    color: COLORS.text,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '800',
    textAlign: 'center',
  },
  eyebrow: {
    color: COLORS.orange,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2.5,
    marginBottom: 6,
  },
  username: {
    color: COLORS.text,
    fontSize: 34,
    lineHeight: 42,
    fontWeight: '800',
    marginBottom: 14,
  },
  badge: {
    alignSelf: 'flex-start',
    paddingVertical: 5,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  badgeOutline: {
    borderWidth: 1,
    borderColor: COLORS.line,
  },
  badgeText: {
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 2,
  },
  badgeTextOn: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 2,
  },

  // Points
  pointsBand: {
    paddingHorizontal: 24,
    paddingVertical: 36,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
  },
  pointsBig: {
    color: COLORS.text,
    fontSize: 52,
    lineHeight: 60,
    fontWeight: '900',
    padding: 0,
    margin: 0,
  },
  pointsDivider: {
    marginVertical: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  pointsSecondary: {
    color: COLORS.gold,
    fontSize: 34,
    lineHeight: 42,
    fontWeight: '800',
    padding: 0,
    margin: 0,
  },

  // Bandes
  band: {
    paddingHorizontal: 24,
    paddingTop: 40,
  },
  sectionLabel: {
    color: COLORS.orange,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2.5,
    marginBottom: 12,
  },
  emptyText: {
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 22,
    paddingVertical: 12,
  },

  // Éléments de liste
  item: {
    paddingVertical: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  itemMeta: {
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.5,
    marginBottom: 6,
  },
  itemTitle: {
    color: COLORS.text,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '800',
    marginBottom: 6,
  },
  itemText: {
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 6,
  },
  itemEntry: {
    color: COLORS.gold,
    fontSize: 14,
    fontWeight: '700',
  },
  amount: {
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '900',
    marginBottom: 4,
  },

  // Actions
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginTop: 8,
  },
  actionButton: {
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.line,
    marginRight: 10,
    marginTop: 8,
  },
  actionButtonPrimary: {
    borderColor: COLORS.orange,
  },
  actionButtonDanger: {
    borderColor: COLORS.error,
  },
  actionButtonDisabled: {
    opacity: 0.5,
  },
  actionText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '700',
  },
  actionTextPrimary: {
    color: COLORS.orange,
  },
  actionTextDanger: {
    color: COLORS.error,
  },
  actionSpinner: {
    marginTop: 8,
  },

  // Parties et runs (hiérarchie par trait fin)
  detailTop: {
    marginTop: 16,
  },
  subBlock: {
    marginTop: 18,
    paddingLeft: 14,
    borderLeftWidth: 1,
    borderLeftColor: COLORS.line,
  },
  subMeta: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.5,
    marginBottom: 4,
  },
  subTitle: {
    color: COLORS.text,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '800',
    marginBottom: 2,
  },
  subText: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 20,
  },
  myOk: {
    color: COLORS.ok,
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '700',
    marginTop: 4,
  },
  myBlocked: {
    color: COLORS.error,
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '700',
    marginTop: 4,
  },
  noRun: {
    marginTop: 12,
  },
  hint: {
    marginTop: 6,
    opacity: 0.8,
  },
  runStake: {
    color: COLORS.gold,
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '700',
    marginTop: 4,
  },
  openRun: {
    color: COLORS.orange,
    fontSize: 13,
    fontWeight: '800',
    marginTop: 10,
  },
  runBlock: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },

  // Transfert de points
  transferToggle: {
    alignSelf: 'flex-start',
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.orange,
  },
  transferToggleText: {
    color: COLORS.orange,
    fontSize: 14,
    fontWeight: '800',
  },
  amountLine: {
    marginTop: 18,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
  },
  amountLineFocused: {
    borderBottomColor: COLORS.orange,
  },
  amountInput: {
    color: COLORS.text,
    fontSize: 22,
    fontWeight: '800',
    paddingVertical: 12,
    paddingHorizontal: 0,
  },
  maxButton: {
    alignSelf: 'flex-start',
    paddingVertical: 10,
  },
  maxText: {
    color: COLORS.muted,
    fontSize: 13,
    fontWeight: '700',
  },
  previewText: {
    color: COLORS.gold,
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '700',
    marginBottom: 12,
  },
  transferButton: {
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 999,
    alignItems: 'center',
    marginTop: 4,
  },
  transferButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  closeLink: {
    alignSelf: 'center',
    paddingVertical: 12,
  },
  closeLinkText: {
    color: COLORS.muted,
    fontSize: 14,
    fontWeight: '700',
  },

  // Pied
  footer: {
    marginTop: 48,
    paddingHorizontal: 24,
    paddingTop: 24,
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  logout: {
    paddingVertical: 12,
    paddingHorizontal: 24,
  },
  logoutText: {
    color: COLORS.muted,
    fontSize: 15,
    fontWeight: '700',
  },
})
