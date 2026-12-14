// =====================================================
// ÉCRAN HOME v2 — app/home.tsx (Expo Router)
// Un seul fichier. Structure de l'écran :
//
//   ┌──────────────────────────────┐
//   │ TopBar  (titre · points · ↻) │  ← fixe
//   ├──────────────────────────────┤
//   │ Contenu de l'onglet          │  ← défile
//   │   Accueil / Sessions /       │
//   │   Points / Compte            │
//   │ (ou détail d'une session)    │
//   ├──────────────────────────────┤
//   │ TabBar  (4 onglets + icônes) │  ← fixe
//   └──────────────────────────────┘
//
// Icônes : @expo/vector-icons (inclus avec Expo)
// Backend : route /home
//   get_home · get_session · join_session · enter_part
//   register_run · transfer_points
// =====================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import Animated, {
  Easing,
  FadeIn,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { API_BASE_URL } from '../lib/api'
import RunDetails from '../components/RunDetails'
import { clearSession, getSession, loadSession, setSession, Session } from '../lib/session'

// =====================================================
// 1. THÈME
// =====================================================
const C = {
  bg:         '#0E1117',
  bar:        '#12161E',
  surface:    '#171B24',
  surface2:   '#1F2430',
  line:       'rgba(255,255,255,0.08)',
  lineStrong: 'rgba(255,255,255,0.16)',
  text:       '#ECE9E1',
  muted:      '#8F95A3',
  active:     '#4FD1C5',
  passive:    '#F2B544',
  primary:    '#8B9BFF',
  onPrimary:  '#0E1117',
  ok:         '#6EE7A1',
  warn:       '#F2B544',
  danger:     '#FF7A7A',
}

const LOGIN_ROUTE = '/login'
const TIMEOUT_MS = 30_000

type IconName = React.ComponentProps<typeof Ionicons>['name']

// =====================================================
// 2. TYPES
// =====================================================
type Profile = {
  username: string
  role: 'user' | 'supreme'
  active_points: number
  passive_points: number
}

type StatusKind = 'draft' | 'open' | 'closed' | 'finished'

type SessionItem = {
  id: string
  name: string
  description: string | null
  entry_points_required: number
  status: StatusKind
  admitted: boolean
}

type Transaction = {
  id: string
  wallet_type: 'active' | 'passive'
  operation: 'credit' | 'debit'
  amount: number
  reason: string
  created_at: string
}

type HomeData = {
  success: true
  profile: Profile
  sessions: SessionItem[]
  transactions: Transaction[]
}

type RunDetail = {
  id: string
  run_number: number
  name: string
  description: string | null
  stake_points: number
  status: StatusKind
  my_status: 'registered' | 'playing' | 'completed' | 'eliminated' | null
  score: number
  kills: number
  deaths: number
}

type PartDetail = {
  id: string
  part_number: number
  name: string
  minimum_active_points: number
  status: 'locked' | 'open' | 'closed'
  my_status: 'pending' | 'eligible' | 'blocked' | 'admitted' | null
  runs: RunDetail[]
}

type DetailState =
  | { state: 'loading' }
  | { state: 'error'; error: string }
  | { state: 'ready'; parts: PartDetail[] }

type Wallet = 'active' | 'passive'
type Feedback = { kind: 'ok' | 'error'; text: string }
type TabKey = 'home' | 'sessions' | 'points' | 'account'

type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string }

// Contrat de la route /home : action → paramètres + réponse
type HomeApi = {
  get_home:        { params: {};                               res: HomeData }
  get_session:     { params: { session_id: string };           res: { success: true; parts: PartDetail[] } }
  join_session:    { params: { session_id: string };           res: { success: true; charged: number } }
  enter_part:      { params: { part_id: string };              res: { success: true } }
  register_run:    { params: { run_id: string };               res: { success: true } }
  transfer_points: { params: { from: Wallet; amount: number }; res: { success: true; active_points: number; passive_points: number } }
}
type HomeAction = keyof HomeApi

// =====================================================
// 3. COUCHE API
// =====================================================
async function post<T>(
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

    const json: any = await res.json().catch(() => null)

    if (!res.ok) {
      return { ok: false, status: res.status, error: json?.error ?? 'Une erreur est survenue.' }
    }
    return { ok: true, data: json as T }
  } catch (e: any) {
    return {
      ok: false,
      status: 0,
      error:
        e?.name === 'AbortError'
          ? 'Le serveur met trop de temps à répondre. Réessaie dans un instant.'
          : 'Connexion impossible. Vérifie ton réseau puis réessaie.',
    }
  } finally {
    clearTimeout(timer)
  }
}

// Un seul refresh à la fois, même si plusieurs requêtes reçoivent un 401 en même temps
let refreshInFlight: Promise<string | null> | null = null

function refreshTokens(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight

  refreshInFlight = (async () => {
    const s = getSession()
    if (!s) return null

    const r = await post<{ success: true; session: Session }>('/login', {
      action: 'refresh',
      refresh_token: s.refresh_token,
    })
    if (!r.ok) return null

    await setSession(r.data.session)
    return r.data.session.access_token
  })().finally(() => {
    refreshInFlight = null
  })

  return refreshInFlight
}

// Appel typé de /home : token, refresh auto sur 401, retour connexion si session perdue (→ null)
function useHomeApi() {
  const router = useRouter()

  const goLogin = useCallback(async () => {
    await clearSession()
    router.replace(LOGIN_ROUTE as any)
  }, [router])

  const call = useCallback(
    async <A extends HomeAction>(
      action: A,
      params: HomeApi[A]['params']
    ): Promise<ApiResult<HomeApi[A]['res']> | null> => {
      const s = await loadSession()
      if (!s) {
        router.replace(LOGIN_ROUTE as any)
        return null
      }

      const body = { action, ...params }
      let r = await post<HomeApi[A]['res']>('/home', body, s.access_token)

      if (!r.ok && r.status === 401) {
        const token = await refreshTokens()
        if (!token) {
          await goLogin()
          return null
        }
        r = await post<HomeApi[A]['res']>('/home', body, token)
      }
      return r
    },
    [router, goLogin]
  )

  return { call, goLogin }
}
type HomeCall = ReturnType<typeof useHomeApi>['call']

// =====================================================
// Utilitaires d'affichage
// =====================================================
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
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}

function plural(n: number, one: string, many: string): string {
  return n > 1 ? many : one
}

type Tone = { label: string; color: string; icon: IconName }

const SESSION_STATUS: Record<StatusKind, Tone> = {
  open:     { label: 'Inscriptions ouvertes', color: C.ok,    icon: 'lock-open' },
  closed:   { label: 'Inscriptions fermées',  color: C.warn,  icon: 'lock-closed' },
  finished: { label: 'Terminée',              color: C.muted, icon: 'flag' },
  draft:    { label: 'Pas encore publiée',    color: C.muted, icon: 'time' },
}

const PART_STATUS: Record<PartDetail['status'], Tone> = {
  locked: { label: 'Pas encore disponible', color: C.muted, icon: 'lock-closed' },
  open:   { label: 'Ouverte',               color: C.ok,    icon: 'lock-open' },
  closed: { label: 'Fermée',                color: C.warn,  icon: 'close-circle' },
}

const RUN_STATUS: Record<StatusKind, Tone> = {
  open:     { label: 'Inscriptions ouvertes', color: C.ok,    icon: 'lock-open' },
  closed:   { label: 'Inscriptions fermées',  color: C.warn,  icon: 'lock-closed' },
  finished: { label: 'Terminé',               color: C.muted, icon: 'flag' },
  draft:    { label: 'À venir',               color: C.muted, icon: 'time' },
}

const RUN_MY_STATUS: Record<NonNullable<RunDetail['my_status']>, Tone> = {
  registered: { label: 'Tu es inscrit. Le run n’a pas encore commencé pour toi.', color: C.primary, icon: 'checkmark-circle' },
  playing:    { label: 'Tu es en jeu.',                                            color: C.ok,      icon: 'play-circle' },
  completed:  { label: 'Tu as terminé ce run.',                                    color: C.ok,      icon: 'ribbon' },
  eliminated: { label: 'Tu as été éliminé.',                                       color: C.danger,  icon: 'skull' },
}

const STATUS_ORDER: Record<StatusKind, number> = { open: 0, closed: 1, finished: 2, draft: 3 }

const TABS: { key: TabKey; label: string; title: string; icon: IconName; iconOn: IconName }[] = [
  { key: 'home',     label: 'Accueil',  title: 'Accueil',      icon: 'home-outline',   iconOn: 'home' },
  { key: 'sessions', label: 'Sessions', title: 'Sessions',     icon: 'trophy-outline', iconOn: 'trophy' },
  { key: 'points',   label: 'Points',   title: 'Mes points',   icon: 'wallet-outline', iconOn: 'wallet' },
  { key: 'account',  label: 'Compte',   title: 'Mon compte',   icon: 'person-outline', iconOn: 'person' },
]

// =====================================================
// 4. HOOKS (données)
// =====================================================
function useHome(call: HomeCall) {
  const [data, setData] = useState<HomeData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
      if (mode === 'initial') setLoading(true)
      if (mode === 'refresh') setRefreshing(true)
      setError(null)

      const r = await call('get_home', {})
      if (!r) return

      if (r.ok) setData(r.data)
      else setError(r.error)

      setLoading(false)
      setRefreshing(false)
    },
    [call]
  )

  useEffect(() => {
    load('initial')
  }, [load])

  const setBalances = useCallback((active: number, passive: number) => {
    setData((prev) =>
      prev ? { ...prev, profile: { ...prev.profile, active_points: active, passive_points: passive } } : prev
    )
  }, [])

  return { data, loading, refreshing, error, load, setBalances }
}

// Parties et runs de la session ouverte à l'écran
function useSessionDetail(call: HomeCall, sessionId: string | null) {
  const [detail, setDetail] = useState<DetailState>({ state: 'loading' })

  const fetchDetail = useCallback(
    async (silent = false) => {
      if (!sessionId) return
      if (!silent) setDetail({ state: 'loading' })

      const r = await call('get_session', { session_id: sessionId })
      if (!r) return
      setDetail(r.ok ? { state: 'ready', parts: r.data.parts } : { state: 'error', error: r.error })
    },
    [call, sessionId]
  )

  useEffect(() => {
    fetchDetail(false)
  }, [fetchDetail])

  return { detail, fetchDetail }
}

// =====================================================
// 5. COMPOSANTS D'INTERFACE
// =====================================================

// ── Compteur animé ────────────────────────────────────
const AnimatedTextInput = Animated.createAnimatedComponent(TextInput)

function CountUp({ value, style }: { value: number; style: any }) {
  const v = useSharedValue(0)

  useEffect(() => {
    v.value = withTiming(value, { duration: 1000, easing: Easing.out(Easing.cubic) })
  }, [value, v])

  const animatedProps = useAnimatedProps(() => ({ text: formatNumber(v.value) } as any))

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

// ── Bouton rond avec icône seule ──────────────────────
function IconButton({
  icon,
  onPress,
  label,
  color = C.text,
  busy,
  filled,
}: {
  icon: IconName
  onPress: () => void
  label: string
  color?: string
  busy?: boolean
  filled?: boolean
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [styles.iconBtn, filled && styles.iconBtnFilled, pressed && { opacity: 0.7 }]}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={icon} size={20} color={color} />}
    </Pressable>
  )
}

// ── Bouton avec icône + texte ─────────────────────────
function Button({
  label,
  icon,
  onPress,
  variant = 'secondary',
  disabled,
  loading,
  full,
}: {
  label: string
  icon?: IconName
  onPress: () => void
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  disabled?: boolean
  loading?: boolean
  full?: boolean
}) {
  const off = disabled || loading
  const color =
    variant === 'primary' ? C.onPrimary : variant === 'danger' ? C.danger : variant === 'ghost' ? C.muted : C.text

  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.btn,
        full && { alignSelf: 'stretch' },
        variant === 'primary' && styles.btnPrimary,
        variant === 'danger' && styles.btnDanger,
        variant === 'ghost' && styles.btnGhost,
        off && styles.btnOff,
        pressed && { opacity: 0.8 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={color} size="small" />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={18} color={color} style={{ marginRight: 8 }} /> : null}
          <Text style={[styles.btnText, { color }]}>{label}</Text>
        </>
      )}
    </Pressable>
  )
}

// ── Pastille (icône + texte court) ────────────────────
function Chip({ icon, label, color = C.muted }: { icon: IconName; label: string; color?: string }) {
  return (
    <View style={[styles.chip, { borderColor: color }]}>
      <Ionicons name={icon} size={13} color={color} style={{ marginRight: 5 }} />
      <Text style={[styles.chipText, { color }]}>{label}</Text>
    </View>
  )
}

// ── Ligne d'état : icône + texte ──────────────────────
function InfoLine({ icon, text, color = C.muted }: { icon: IconName; text: string; color?: string }) {
  return (
    <View style={styles.infoLine}>
      <Ionicons name={icon} size={17} color={color} style={{ marginTop: 2, marginRight: 8 }} />
      <Text style={[styles.infoText, { color }]}>{text}</Text>
    </View>
  )
}

// ── Message de retour ─────────────────────────────────
function Notice({ feedback }: { feedback: Feedback | null }) {
  if (!feedback) return null
  const ok = feedback.kind === 'ok'
  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      style={[styles.notice, { borderColor: ok ? C.ok : C.danger }]}
    >
      <Ionicons
        name={ok ? 'checkmark-circle' : 'alert-circle'}
        size={20}
        color={ok ? C.ok : C.danger}
        style={{ marginRight: 10 }}
      />
      <Text style={[styles.noticeText, { color: ok ? C.ok : C.danger }]}>{feedback.text}</Text>
    </Animated.View>
  )
}

// ── Titre de section ──────────────────────────────────
function SectionTitle({ title, help }: { title: string; help?: string }) {
  return (
    <View style={styles.sectionTitleWrap}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {help ? <Text style={styles.sectionHelp}>{help}</Text> : null}
    </View>
  )
}

// ── État vide / erreur ────────────────────────────────
function EmptyState({
  icon,
  title,
  text,
  onRetry,
  error,
}: {
  icon: IconName
  title: string
  text?: string
  onRetry?: () => void
  error?: boolean
}) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Ionicons name={icon} size={26} color={error ? C.danger : C.muted} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {text ? <Text style={[styles.small, { textAlign: 'center' }]}>{text}</Text> : null}
      {onRetry ? (
        <View style={{ marginTop: 14 }}>
          <Button label="Réessayer" icon="refresh" onPress={onRetry} />
        </View>
      ) : null}
    </View>
  )
}

// ── Barre du haut (fixe) ──────────────────────────────
function TopBar({
  title,
  icon,
  onBack,
  profile,
  onPoints,
  onRefresh,
  refreshing,
}: {
  title: string
  icon?: IconName
  onBack?: () => void
  profile?: Profile
  onPoints: () => void
  onRefresh: () => void
  refreshing: boolean
}) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
      <View style={styles.topLeft}>
        {onBack ? (
          <IconButton icon="arrow-back" label="Retour" onPress={onBack} filled />
        ) : icon ? (
          <View style={styles.topIcon}>
            <Ionicons name={icon} size={20} color={C.primary} />
          </View>
        ) : null}
        <Text style={styles.topTitle} numberOfLines={1}>
          {title}
        </Text>
      </View>

      <View style={styles.topRight}>
        {profile ? (
          <Pressable onPress={onPoints} style={styles.pointsPill} accessibilityLabel="Voir mes points">
            <Ionicons name="flash" size={14} color={C.active} />
            <Text style={[styles.pointsPillText, { color: C.active }]}>{formatNumber(profile.active_points)}</Text>
            <View style={styles.pointsPillSep} />
            <Ionicons name="wallet" size={14} color={C.passive} />
            <Text style={[styles.pointsPillText, { color: C.passive }]}>{formatNumber(profile.passive_points)}</Text>
          </Pressable>
        ) : null}
        <IconButton icon="refresh" label="Actualiser" onPress={onRefresh} busy={refreshing} />
      </View>
    </View>
  )
}

// ── Barre d'onglets (fixe) ────────────────────────────
function TabBar({
  current,
  onChange,
  badges,
}: {
  current: TabKey
  onChange: (k: TabKey) => void
  badges: Partial<Record<TabKey, number>>
}) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {TABS.map((t) => {
        const on = current === t.key
        const badge = badges[t.key] ?? 0
        return (
          <Pressable
            key={t.key}
            onPress={() => onChange(t.key)}
            style={styles.tabItem}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t.label}
          >
            <View style={[styles.tabIconWrap, on && styles.tabIconWrapOn]}>
              <Ionicons name={on ? t.iconOn : t.icon} size={22} color={on ? C.primary : C.muted} />
              {badge > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{badge > 9 ? '9+' : badge}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.tabLabel, on && { color: C.primary }]}>{t.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

// ── Contenu d'onglet qui défile ───────────────────────
function TabScroll({
  refreshing,
  onRefresh,
  children,
}: {
  refreshing: boolean
  onRefresh: () => void
  children: React.ReactNode
}) {
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={C.primary}
          colors={[C.primary]}
          progressBackgroundColor={C.surface}
        />
      }
      contentContainerStyle={styles.scrollContent}
    >
      {children}
    </ScrollView>
  )
}

// ── Schéma Session → Partie → Run ─────────────────────
function Hierarchy({ done }: { done?: [boolean, boolean, boolean] }) {
  const steps: { icon: IconName; title: string; text: string }[] = [
    { icon: 'trophy',      title: 'Session', text: 'Un événement. L’entrée peut coûter des points.' },
    { icon: 'layers',      title: 'Partie',  text: 'Une étape de la session. Demande un minimum de points actifs.' },
    { icon: 'play-circle', title: 'Run',     text: 'Une manche où tu joues et gagnes un score.' },
  ]
  return (
    <View style={styles.card}>
      {steps.map((s, i) => {
        const ok = done?.[i]
        return (
          <View key={s.title}>
            <View style={styles.hierRow}>
              <View style={[styles.hierIcon, ok && { backgroundColor: C.ok }]}>
                <Ionicons name={ok ? 'checkmark' : s.icon} size={20} color={ok ? C.onPrimary : C.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.hierTitle}>
                  {i + 1}. {s.title}
                </Text>
                <Text style={styles.small}>{s.text}</Text>
              </View>
            </View>
            {i < steps.length - 1 ? <View style={styles.hierLine} /> : null}
          </View>
        )
      })}
    </View>
  )
}

// ── Carte d'un solde ──────────────────────────────────
function WalletCard({
  wallet,
  value,
  big,
}: {
  wallet: Wallet
  value: number
  big?: boolean
}) {
  const isActive = wallet === 'active'
  const color = isActive ? C.active : C.passive
  return (
    <View style={[styles.walletCard, { borderColor: color }]}>
      <View style={styles.walletHead}>
        <View style={[styles.walletIcon, { backgroundColor: color }]}>
          <Ionicons name={isActive ? 'flash' : 'wallet'} size={16} color={C.onPrimary} />
        </View>
        <Text style={styles.walletLabel}>{isActive ? 'Points actifs' : 'Points passifs'}</Text>
      </View>
      <CountUp value={value} style={[big ? styles.walletValueBig : styles.walletValue, { color }]} />
      <Text style={styles.small}>
        {isActive
          ? 'Pour jouer : ils paient l’entrée des sessions et ouvrent l’accès aux parties.'
          : 'Ta réserve. Transfère-les en points actifs pour pouvoir les utiliser.'}
      </Text>
    </View>
  )
}

// ── Transfert de points ───────────────────────────────
function TransferCard({
  profile,
  call,
  onBalances,
  onReload,
}: {
  profile: Profile
  call: HomeCall
  onBalances: (active: number, passive: number) => void
  onReload: () => void
}) {
  const [from, setFrom] = useState<Wallet>('passive')
  const [amountText, setAmountText] = useState('')
  const [focused, setFocused] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  const to: Wallet = from === 'passive' ? 'active' : 'passive'
  const balance = from === 'passive' ? profile.passive_points : profile.active_points
  const amount = Number(amountText || 0)
  const valid = Number.isSafeInteger(amount) && amount > 0 && amount <= balance
  const afterActive = profile.active_points + (from === 'passive' ? amount : -amount)
  const afterPassive = profile.passive_points + (from === 'passive' ? -amount : amount)

  const walletName = (w: Wallet) => (w === 'active' ? 'Actifs' : 'Passifs')
  const walletColor = (w: Wallet) => (w === 'active' ? C.active : C.passive)
  const walletIcon = (w: Wallet): IconName => (w === 'active' ? 'flash' : 'wallet')
  const walletBalance = (w: Wallet) => (w === 'active' ? profile.active_points : profile.passive_points)

  const submit = async () => {
    if (busy) return
    setFeedback(null)

    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setFeedback({ kind: 'error', text: 'Saisis un nombre de points supérieur à 0.' })
      return
    }
    if (amount > balance) {
      setFeedback({
        kind: 'error',
        text: `Tu n’as que ${formatNumber(balance)} points ${from === 'passive' ? 'passifs' : 'actifs'} disponibles.`,
      })
      return
    }

    setBusy(true)
    const r = await call('transfer_points', { from, amount })
    setBusy(false)
    if (!r) return

    if (!r.ok) {
      setFeedback({ kind: 'error', text: r.error })
      onReload()
      return
    }

    onBalances(r.data.active_points, r.data.passive_points)
    setAmountText('')
    setFeedback({ kind: 'ok', text: `${formatNumber(amount)} ${plural(amount, 'point transféré', 'points transférés')}.` })
    onReload()
  }

  const Side = ({ wallet, label }: { wallet: Wallet; label: string }) => (
    <View style={styles.sideBox}>
      <Text style={styles.small}>{label}</Text>
      <View style={styles.sideRow}>
        <Ionicons name={walletIcon(wallet)} size={16} color={walletColor(wallet)} />
        <Text style={[styles.sideName, { color: walletColor(wallet) }]}>{walletName(wallet)}</Text>
      </View>
      <Text style={styles.sideBalance}>{formatNumber(walletBalance(wallet))}</Text>
    </View>
  )

  return (
    <View style={styles.card}>
      <InfoLine icon="information-circle" text="1 point transféré = 1 point reçu. Aucun frais, à tout moment." />

      <View style={styles.swapRow}>
        <Side wallet={from} label="De" />
        <IconButton
          icon="swap-horizontal"
          label="Inverser le sens du transfert"
          color={C.primary}
          filled
          onPress={() => {
            setFrom(to)
            setFeedback(null)
          }}
        />
        <Side wallet={to} label="Vers" />
      </View>

      <Text style={styles.fieldLabel}>Combien de points ?</Text>
      <View style={[styles.field, focused && { borderColor: C.primary }]}>
        <TextInput
          value={amountText}
          onChangeText={(t) => setAmountText(t.replace(/[^0-9]/g, '').slice(0, 12))}
          placeholder="0"
          placeholderTextColor={C.muted}
          selectionColor={C.primary}
          keyboardType="number-pad"
          style={styles.fieldInput}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
      </View>

      <View style={styles.quickRow}>
        <Pressable
          style={styles.quick}
          disabled={balance <= 0}
          onPress={() => setAmountText(String(Math.floor(balance / 2)))}
        >
          <Text style={styles.quickText}>Moitié</Text>
        </Pressable>
        <Pressable style={styles.quick} disabled={balance <= 0} onPress={() => setAmountText(String(balance))}>
          <Text style={styles.quickText}>Tout</Text>
        </Pressable>
      </View>

      {valid ? (
        <View style={styles.preview}>
          <Text style={styles.small}>Après le transfert</Text>
          <Text style={styles.previewLine}>
            <Text style={{ color: C.active }}>{formatNumber(afterActive)} actifs</Text>
            {'    '}
            <Text style={{ color: C.passive }}>{formatNumber(afterPassive)} passifs</Text>
          </Text>
        </View>
      ) : null}

      <Notice feedback={feedback} />

      <View style={{ marginTop: 14 }}>
        <Button
          variant="primary"
          icon="swap-horizontal"
          label={`Transférer vers les ${to === 'active' ? 'actifs' : 'passifs'}`}
          onPress={submit}
          loading={busy}
          disabled={!valid}
          full
        />
      </View>
    </View>
  )
}

// ── Ligne d'historique ────────────────────────────────
function TransactionRow({ t }: { t: Transaction }) {
  const credit = t.operation === 'credit'
  const color = credit ? C.ok : C.danger
  return (
    <View style={styles.txRow}>
      <View style={[styles.txIcon, { backgroundColor: credit ? 'rgba(110,231,161,0.12)' : 'rgba(255,122,122,0.12)' }]}>
        <Ionicons name={credit ? 'arrow-down' : 'arrow-up'} size={18} color={color} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.txReason}>{t.reason}</Text>
        <Text style={styles.small}>
          {t.wallet_type === 'active' ? 'Points actifs' : 'Points passifs'} · {formatDate(t.created_at)}
        </Text>
      </View>
      <Text style={[styles.txAmount, { color }]}>
        {credit ? '+' : '−'}
        {formatNumber(t.amount)}
      </Text>
    </View>
  )
}

// ── Carte session (liste) ─────────────────────────────
function SessionRow({ session, onOpen }: { session: SessionItem; onOpen: () => void }) {
  const tone = SESSION_STATUS[session.status]
  const cost = session.entry_points_required
  return (
    <Pressable onPress={onOpen} style={({ pressed }) => [styles.card, styles.sessionRow, pressed && { opacity: 0.85 }]}>
      <View style={[styles.sessionIcon, { backgroundColor: session.admitted ? C.primary : C.surface2 }]}>
        <Ionicons name="trophy" size={22} color={session.admitted ? C.onPrimary : C.muted} />
      </View>

      <View style={{ flex: 1 }}>
        <Text style={styles.sessionName} numberOfLines={1}>
          {session.name}
        </Text>
        <View style={styles.chipRow}>
          <Chip icon={tone.icon} label={tone.label} color={tone.color} />
          <Chip
            icon="ticket"
            label={cost > 0 ? `${formatNumber(cost)} pts` : 'Gratuit'}
            color={C.active}
          />
          {session.admitted ? <Chip icon="checkmark-circle" label="Inscrit" color={C.primary} /> : null}
        </View>
      </View>

      <Ionicons name="chevron-forward" size={20} color={C.muted} />
    </Pressable>
  )
}

// ── Run ───────────────────────────────────────────────
function RunCard({
  run,
  partEntered,
  busy,
  onOpen,
  onRegister,
}: {
  run: RunDetail
  partEntered: boolean
  busy: boolean
  onOpen: () => void
  onRegister: () => void
}) {
  const tone = RUN_STATUS[run.status]
  const canRegister = run.status === 'open' && partEntered && run.my_status === null
  const needPart = run.status === 'open' && !partEntered && run.my_status === null
  const played = run.my_status && run.my_status !== 'registered'
  const mine = run.my_status ? RUN_MY_STATUS[run.my_status] : null

  return (
    <View style={styles.run}>
      <Pressable onPress={onOpen} style={styles.runHead} accessibilityRole="button">
        <View style={styles.runIcon}>
          <Ionicons name="play" size={16} color={C.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.runTitle}>
            Run {run.run_number} · {run.name}
          </Text>
          {run.description ? <Text style={styles.small}>{run.description}</Text> : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={C.muted} />
      </Pressable>

      <View style={styles.chipRow}>
        <Chip icon={tone.icon} label={tone.label} color={tone.color} />
        <Chip
          icon="diamond"
          label={`Mise ${formatNumber(run.stake_points)} ${plural(run.stake_points, 'pt', 'pts')}`}
          color={C.passive}
        />
      </View>

      {mine ? <InfoLine icon={mine.icon} text={mine.label} color={mine.color} /> : null}

      {played ? (
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{formatNumber(run.score)}</Text>
            <Text style={styles.small}>Score</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{run.kills}</Text>
            <Text style={styles.small}>{plural(run.kills, 'Élimination', 'Éliminations')}</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{run.deaths}</Text>
            <Text style={styles.small}>{plural(run.deaths, 'Mort', 'Morts')}</Text>
          </View>
        </View>
      ) : null}

      {needPart ? <InfoLine icon="information-circle" text="Entre d’abord dans la partie pour t’inscrire." /> : null}

      {canRegister ? (
        <View style={styles.actions}>
          <Button variant="primary" icon="add-circle" label="S’inscrire au run" onPress={onRegister} loading={busy} />
        </View>
      ) : null}
    </View>
  )
}

// ── Partie ────────────────────────────────────────────
function PartCard({
  part,
  sessionOpen,
  activePoints,
  busyKey,
  onEnter,
  onRegister,
  onOpenRun,
}: {
  part: PartDetail
  sessionOpen: boolean
  activePoints: number
  busyKey: string | null
  onEnter: () => void
  onRegister: (runId: string) => void
  onOpenRun: (runId: string) => void
}) {
  const tone = PART_STATUS[part.status]
  const entered = part.my_status === 'admitted'
  const canEnter = part.status === 'open' && !entered && sessionOpen
  const missing = Math.max(0, part.minimum_active_points - activePoints)
  const partKey = `part:${part.id}`

  return (
    <View style={styles.card}>
      <View style={styles.partHead}>
        <View style={[styles.partIcon, { backgroundColor: entered ? C.ok : C.surface2 }]}>
          <Ionicons name={entered ? 'checkmark' : 'layers'} size={20} color={entered ? C.onPrimary : C.muted} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.partTitle}>
            Partie {part.part_number} · {part.name}
          </Text>
          <View style={styles.chipRow}>
            <Chip icon={tone.icon} label={tone.label} color={tone.color} />
            <Chip
              icon="flash"
              label={part.minimum_active_points > 0 ? `Min. ${formatNumber(part.minimum_active_points)}` : 'Sans minimum'}
              color={C.active}
            />
          </View>
        </View>
      </View>

      {entered ? <InfoLine icon="checkmark-circle" text="Tu es dans cette partie." color={C.ok} /> : null}

      {part.my_status === 'blocked' ? (
        <InfoLine
          icon="alert-circle"
          color={C.danger}
          text={
            missing > 0
              ? `Accès refusé : il te manque ${formatNumber(missing)} points actifs. Transfère des points passifs, puis réessaie.`
              : 'Tu as maintenant assez de points actifs : tu peux réessayer d’entrer.'
          }
        />
      ) : null}

      {part.status === 'locked' ? <InfoLine icon="time" text="Cette partie s’ouvrira plus tard." /> : null}

      {canEnter ? (
        <View style={styles.actions}>
          <Button
            variant="primary"
            icon="log-in"
            label={part.my_status === 'blocked' ? 'Réessayer d’entrer' : 'Entrer dans la partie'}
            onPress={onEnter}
            loading={busyKey === partKey}
          />
        </View>
      ) : null}

      {part.status !== 'locked' && part.runs.length === 0 ? (
        <InfoLine icon="information-circle" text="Aucun run n’est encore prévu dans cette partie." />
      ) : null}

      {part.runs.map((r) => (
        <RunCard
          key={r.id}
          run={r}
          partEntered={entered}
          busy={busyKey === `run:${r.id}`}
          onOpen={() => onOpenRun(r.id)}
          onRegister={() => onRegister(r.id)}
        />
      ))}
    </View>
  )
}

// ── Écran de détail d'une session ─────────────────────
function SessionDetailView({
  session,
  detail,
  activePoints,
  busyKey,
  message,
  onJoin,
  onRetry,
  onEnterPart,
  onRegisterRun,
  onOpenRun,
  refreshing,
  onRefresh,
}: {
  session: SessionItem
  detail: DetailState
  activePoints: number
  busyKey: string | null
  message: Feedback | null
  onJoin: () => void
  onRetry: () => void
  onEnterPart: (partId: string) => void
  onRegisterRun: (runId: string) => void
  onOpenRun: (runId: string) => void
  refreshing: boolean
  onRefresh: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const tone = SESSION_STATUS[session.status]
  const cost = session.entry_points_required
  const canJoin = !session.admitted && session.status === 'open'
  const missing = Math.max(0, cost - activePoints)

  const parts = detail.state === 'ready' ? detail.parts : []
  const progress: [boolean, boolean, boolean] = [
    session.admitted,
    parts.some((p) => p.my_status === 'admitted'),
    parts.some((p) => p.runs.some((r) => r.my_status !== null)),
  ]

  const handleJoin = () => {
    if (cost > 0 && !confirming) {
      setConfirming(true)
      return
    }
    setConfirming(false)
    onJoin()
  }

  return (
    <TabScroll refreshing={refreshing} onRefresh={onRefresh}>
      {/* Carte principale */}
      <View style={styles.card}>
        <View style={styles.chipRow}>
          <Chip icon={tone.icon} label={tone.label} color={tone.color} />
          {session.admitted ? <Chip icon="checkmark-circle" label="Inscrit" color={C.primary} /> : null}
        </View>
        <Text style={styles.detailTitle}>{session.name}</Text>
        {session.description ? <Text style={styles.body}>{session.description}</Text> : null}

        <View style={styles.entryBox}>
          <Ionicons name="ticket" size={20} color={C.active} style={{ marginRight: 10 }} />
          <View style={{ flex: 1 }}>
            <Text style={styles.small}>Prix d’entrée</Text>
            <Text style={styles.entryValue}>{cost > 0 ? `${formatNumber(cost)} points actifs` : 'Gratuit'}</Text>
          </View>
        </View>

        {!session.admitted && session.status === 'closed' ? (
          <InfoLine icon="lock-closed" text="Les inscriptions sont fermées pour cette session." color={C.warn} />
        ) : null}
        {!session.admitted && session.status === 'finished' ? (
          <InfoLine icon="flag" text="Cette session est terminée." />
        ) : null}
        {session.admitted ? (
          <InfoLine icon="checkmark-circle" text="Tu es inscrit. Choisis une partie ci-dessous." color={C.ok} />
        ) : null}

        {canJoin && missing > 0 ? (
          <InfoLine
            icon="alert-circle"
            color={C.warn}
            text={`Il te manque ${formatNumber(missing)} points actifs. Transfère des points passifs depuis l’onglet Points.`}
          />
        ) : null}

        {confirming ? (
          <InfoLine
            icon="warning"
            color={C.warn}
            text={`${formatNumber(cost)} points actifs seront débités de ton solde. Cette action est définitive.`}
          />
        ) : null}

        {canJoin ? (
          <View style={styles.actions}>
            <Button
              variant={confirming ? 'danger' : 'primary'}
              icon={confirming ? 'card' : 'log-in'}
              label={
                confirming
                  ? `Confirmer : payer ${formatNumber(cost)} pts`
                  : cost > 0
                    ? `S’inscrire pour ${formatNumber(cost)} pts`
                    : 'S’inscrire gratuitement'
              }
              onPress={handleJoin}
              loading={busyKey === `join:${session.id}`}
              disabled={missing > 0}
            />
            {confirming ? <Button variant="ghost" label="Annuler" onPress={() => setConfirming(false)} /> : null}
          </View>
        ) : null}
      </View>

      <Notice feedback={message} />

      {/* Parcours */}
      <SectionTitle title="Ton parcours" help="Les étapes à suivre pour jouer. Une coche verte = étape faite." />
      <Hierarchy done={progress} />

      {/* Parties */}
      {session.admitted ? (
        <>
          <SectionTitle title="Parties" help="Entre dans une partie, puis inscris-toi à ses runs." />
          {detail.state === 'loading' ? (
            <View style={{ paddingVertical: 24 }}>
              <ActivityIndicator color={C.primary} />
            </View>
          ) : null}
          {detail.state === 'error' ? (
            <EmptyState error icon="cloud-offline" title="Chargement impossible" text={detail.error} onRetry={onRetry} />
          ) : null}
          {detail.state === 'ready' && detail.parts.length === 0 ? (
            <EmptyState icon="layers-outline" title="Aucune partie pour l’instant" text="Elles apparaîtront ici dès qu’elles seront créées." />
          ) : null}
          {detail.state === 'ready'
            ? detail.parts.map((p) => (
                <View key={p.id} style={styles.gap}>
                  <PartCard
                    part={p}
                    sessionOpen={session.status === 'open'}
                    activePoints={activePoints}
                    busyKey={busyKey}
                    onEnter={() => onEnterPart(p.id)}
                    onRegister={onRegisterRun}
                    onOpenRun={onOpenRun}
                  />
                </View>
              ))
            : null}
        </>
      ) : null}
    </TabScroll>
  )
}

// =====================================================
// 6. ÉCRAN
// =====================================================
const TX_PREVIEW = 6
type SessionFilter = 'all' | 'open' | 'mine'

export default function HomeScreen() {
  const router = useRouter()
  const { call } = useHomeApi()
  const { data, loading, refreshing, error, load, setBalances } = useHome(call)

  const [tab, setTab] = useState<TabKey>('home')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [filter, setFilter] = useState<SessionFilter>('all')
  const [showAllTx, setShowAllTx] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [message, setMessage] = useState<Feedback | null>(null)
  const [activeRunId, setActiveRunId] = useState<string | null>(null)

  const { detail, fetchDetail } = useSessionDetail(call, selectedId)

  const profile = data?.profile
  const sessions = useMemo(
    () =>
      data
        ? [...data.sessions].sort(
            (a, b) =>
              STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || Number(b.admitted) - Number(a.admitted)
          )
        : [],
    [data]
  )

  const selected = sessions.find((s) => s.id === selectedId) ?? null
  const openToJoin = sessions.filter((s) => s.status === 'open' && !s.admitted)
  const mySessions = sessions.filter((s) => s.admitted)

  const changeTab = (k: TabKey) => {
    setMessage(null)
    setSelectedId(null)
    setTab(k)
  }

  const openSession = (id: string) => {
    setMessage(null)
    setTab('sessions')
    setSelectedId(id)
  }

  const onRefresh = () => {
    setMessage(null)
    load('refresh')
    if (selectedId) fetchDetail(true)
  }

  const handleJoin = async (s: SessionItem) => {
    if (busyKey) return
    setMessage(null)
    setBusyKey(`join:${s.id}`)
    const r = await call('join_session', { session_id: s.id })
    setBusyKey(null)
    if (!r) return

    if (!r.ok) {
      setMessage({ kind: 'error', text: r.error })
      load('silent')
      return
    }

    setMessage({
      kind: 'ok',
      text:
        r.data.charged > 0
          ? `Inscription confirmée. ${formatNumber(r.data.charged)} points actifs ont été débités.`
          : 'Inscription confirmée.',
    })
    await load('silent')
    fetchDetail(false)
  }

  // Entrer dans une partie / s'inscrire à un run : même logique
  const handlePlayerAction = async (key: string, run: () => ReturnType<HomeCall>, okText: string) => {
    if (busyKey) return
    setMessage(null)
    setBusyKey(key)
    const r = await run()
    setBusyKey(null)
    if (!r) return

    setMessage(r.ok ? { kind: 'ok', text: okText } : { kind: 'error', text: r.error })
    await fetchDetail(true)
    load('silent') // les points actifs ont pu changer
  }

  const logout = async () => {
    const s = getSession()
    await clearSession()
    if (s) void post('/login', { action: 'logout' }, s.access_token)
    router.replace(LOGIN_ROUTE as any)
  }

  // ── Contenu de chaque onglet ────────────────────────
  const renderHome = (p: Profile) => {
    const next = mySessions.find((s) => s.status === 'open') ?? null
    const noPlayablePoints = p.active_points === 0 && p.passive_points > 0

    return (
      <TabScroll refreshing={refreshing} onRefresh={onRefresh}>
        {/* Bienvenue */}
        <View style={styles.welcome}>
          <View style={styles.avatar}>
            <Text style={styles.avatarLetter}>{p.username.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.small}>Bon retour,</Text>
            <Text style={styles.username} numberOfLines={1}>
              {p.username}
            </Text>
          </View>
        </View>

        {/* Prochaine étape */}
        <SectionTitle title="Prochaine étape" />
        {next ? (
          <Pressable onPress={() => openSession(next.id)} style={[styles.card, styles.nextCard]}>
            <Ionicons name="play-circle" size={34} color={C.primary} style={{ marginRight: 14 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Continue « {next.name} »</Text>
              <Text style={styles.small}>Entre dans une partie ou inscris-toi à un run.</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={C.muted} />
          </Pressable>
        ) : openToJoin.length > 0 ? (
          <Pressable onPress={() => changeTab('sessions')} style={[styles.card, styles.nextCard]}>
            <Ionicons name="trophy" size={32} color={C.primary} style={{ marginRight: 14 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>
                {openToJoin.length} {plural(openToJoin.length, 'session ouverte', 'sessions ouvertes')}
              </Text>
              <Text style={styles.small}>Rejoins-en une pour commencer à jouer.</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={C.muted} />
          </Pressable>
        ) : (
          <EmptyState
            icon="hourglass-outline"
            title="Aucune session ouverte"
            text="Reviens plus tard ou tire l’écran vers le bas pour actualiser."
          />
        )}

        {noPlayablePoints ? (
          <Pressable onPress={() => changeTab('points')} style={[styles.card, styles.nextCard, { marginTop: 12 }]}>
            <Ionicons name="swap-horizontal" size={30} color={C.passive} style={{ marginRight: 14 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Tu n’as aucun point actif</Text>
              <Text style={styles.small}>Transfère des points passifs pour pouvoir t’inscrire.</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={C.muted} />
          </Pressable>
        ) : null}

        {/* Points */}
        <SectionTitle title="Tes points" />
        <View style={styles.twoCols}>
          <View style={{ flex: 1 }}>
            <WalletCard wallet="active" value={p.active_points} />
          </View>
          <View style={{ flex: 1 }}>
            <WalletCard wallet="passive" value={p.passive_points} />
          </View>
        </View>

        {/* Raccourcis */}
        <SectionTitle title="Raccourcis" />
        <View style={styles.tiles}>
          {(
            [
              { icon: 'trophy', label: 'Sessions', onPress: () => changeTab('sessions') },
              { icon: 'swap-horizontal', label: 'Transférer', onPress: () => changeTab('points') },
              { icon: 'receipt', label: 'Historique', onPress: () => changeTab('points') },
              { icon: 'person', label: 'Mon compte', onPress: () => changeTab('account') },
            ] as { icon: IconName; label: string; onPress: () => void }[]
          ).map((t) => (
            <Pressable key={t.label} onPress={t.onPress} style={styles.tile}>
              <View style={styles.tileIcon}>
                <Ionicons name={t.icon} size={24} color={C.primary} />
              </View>
              <Text style={styles.tileLabel}>{t.label}</Text>
            </Pressable>
          ))}
        </View>

        {/* Guide */}
        <SectionTitle title="Comment ça marche ?" help="Le jeu se déroule toujours dans cet ordre." />
        <Hierarchy />
      </TabScroll>
    )
  }

  const renderSessions = () => {
    const list = filter === 'open' ? sessions.filter((s) => s.status === 'open') : filter === 'mine' ? mySessions : sessions
    const filters: { key: SessionFilter; label: string; count: number }[] = [
      { key: 'all', label: 'Toutes', count: sessions.length },
      { key: 'open', label: 'Ouvertes', count: sessions.filter((s) => s.status === 'open').length },
      { key: 'mine', label: 'Mes sessions', count: mySessions.length },
    ]

    return (
      <TabScroll refreshing={refreshing} onRefresh={onRefresh}>
        <View style={styles.segment}>
          {filters.map((f) => {
            const on = filter === f.key
            return (
              <Pressable key={f.key} onPress={() => setFilter(f.key)} style={[styles.segmentItem, on && styles.segmentItemOn]}>
                <Text style={[styles.segmentText, on && { color: C.text }]}>
                  {f.label} ({f.count})
                </Text>
              </Pressable>
            )
          })}
        </View>

        <Text style={[styles.sectionHelp, { marginBottom: 12 }]}>
          Appuie sur une session pour voir son prix, ses parties et t’inscrire.
        </Text>

        {list.length === 0 ? (
          <EmptyState
            icon="trophy-outline"
            title={filter === 'mine' ? 'Tu n’es inscrit à aucune session' : 'Aucune session'}
            text={filter === 'mine' ? 'Va dans « Ouvertes » pour en rejoindre une.' : 'Tire l’écran vers le bas pour actualiser.'}
          />
        ) : (
          list.map((s) => (
            <View key={s.id} style={styles.gap}>
              <SessionRow session={s} onOpen={() => openSession(s.id)} />
            </View>
          ))
        )}
      </TabScroll>
    )
  }

  const renderPoints = (p: Profile) => {
    const txs = data?.transactions ?? []
    const shown = showAllTx ? txs : txs.slice(0, TX_PREVIEW)

    return (
      <TabScroll refreshing={refreshing} onRefresh={onRefresh}>
        <WalletCard wallet="active" value={p.active_points} big />
        <View style={{ height: 12 }} />
        <WalletCard wallet="passive" value={p.passive_points} big />

        <SectionTitle title="Transférer" help="Déplace tes points d’un solde à l’autre." />
        <TransferCard profile={p} call={call} onBalances={setBalances} onReload={() => load('silent')} />

        <SectionTitle title="Historique" help="Chaque ajout (flèche verte) ou retrait (flèche rouge) de points." />
        {txs.length === 0 ? (
          <EmptyState
            icon="receipt-outline"
            title="Aucun mouvement"
            text="Ils apparaîtront ici dès que tu joueras ou transféreras des points."
          />
        ) : (
          <View style={styles.card}>
            {shown.map((t) => (
              <TransactionRow key={t.id} t={t} />
            ))}
            {txs.length > TX_PREVIEW ? (
              <Pressable onPress={() => setShowAllTx((v) => !v)} style={styles.moreLink}>
                <Text style={styles.link}>{showAllTx ? 'Voir moins' : `Voir les ${txs.length} mouvements`}</Text>
                <Ionicons name={showAllTx ? 'chevron-up' : 'chevron-down'} size={16} color={C.primary} style={{ marginLeft: 4 }} />
              </Pressable>
            ) : null}
          </View>
        )}
      </TabScroll>
    )
  }

  const renderAccount = (p: Profile) => {
    const supreme = p.role === 'supreme'
    const faq: { icon: IconName; q: string; a: string }[] = [
      { icon: 'flash', q: 'À quoi servent les points actifs ?', a: 'Ils paient l’entrée des sessions et doivent atteindre un minimum pour entrer dans une partie.' },
      { icon: 'wallet', q: 'Et les points passifs ?', a: 'C’est ta réserve. Tu peux les transférer en actifs à tout moment, sans frais.' },
      { icon: 'diamond', q: 'Que veut dire « mise » ?', a: 'C’est le nombre de points en jeu dans un run.' },
    ]

    return (
      <TabScroll refreshing={refreshing} onRefresh={onRefresh}>
        <View style={[styles.card, styles.welcome]}>
          <View style={styles.avatar}>
            <Text style={styles.avatarLetter}>{p.username.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.username} numberOfLines={1}>
              {p.username}
            </Text>
            <View style={styles.chipRow}>
              <Chip icon={supreme ? 'shield-checkmark' : 'shield'} label={supreme ? 'Supreme' : 'Guerrier'} color={C.primary} />
            </View>
          </View>
        </View>

        <SectionTitle title="Questions fréquentes" />
        {faq.map((f) => (
          <View key={f.q} style={[styles.card, styles.gap]}>
            <View style={styles.faqHead}>
              <Ionicons name={f.icon} size={18} color={C.primary} style={{ marginRight: 8 }} />
              <Text style={styles.cardTitle}>{f.q}</Text>
            </View>
            <Text style={styles.body}>{f.a}</Text>
          </View>
        ))}

        <View style={{ marginTop: 28 }}>
          <Button variant="danger" icon="log-out" label="Se déconnecter" onPress={logout} full />
        </View>
      </TabScroll>
    )
  }

  // ── Rendu ───────────────────────────────────────────
  const current = TABS.find((t) => t.key === tab)!

  const renderBody = () => {
    if (loading && !data) {
      return (
        <View style={styles.centerState}>
          <ActivityIndicator color={C.primary} size="large" />
          <Text style={[styles.body, { marginTop: 16 }]}>Chargement de ton profil…</Text>
        </View>
      )
    }
    if (!data || !profile) {
      return (
        <View style={styles.centerState}>
          <EmptyState
            error
            icon="cloud-offline"
            title="Chargement impossible"
            text={error ?? undefined}
            onRetry={() => load('initial')}
          />
        </View>
      )
    }

    if (tab === 'sessions' && selectedId) {
      if (!selected) {
        return (
          <View style={styles.centerState}>
            <EmptyState icon="search" title="Session introuvable" text="Elle n’existe plus ou n’est plus visible." />
          </View>
        )
      }
      return (
        <SessionDetailView
          session={selected}
          detail={detail}
          activePoints={profile.active_points}
          busyKey={busyKey}
          message={message}
          refreshing={refreshing}
          onRefresh={onRefresh}
          onJoin={() => handleJoin(selected)}
          onRetry={() => fetchDetail(false)}
          onOpenRun={setActiveRunId}
          onEnterPart={(partId) =>
            handlePlayerAction(
              `part:${partId}`,
              () => call('enter_part', { part_id: partId }),
              'Tu es entré dans la partie. Tu peux maintenant t’inscrire à ses runs.'
            )
          }
          onRegisterRun={(runId) =>
            handlePlayerAction(`run:${runId}`, () => call('register_run', { run_id: runId }), 'Inscription au run confirmée.')
          }
        />
      )
    }

    if (tab === 'home') return renderHome(profile)
    if (tab === 'sessions') return renderSessions()
    if (tab === 'points') return renderPoints(profile)
    return renderAccount(profile)
  }

  return (
    <View style={styles.root}>
      <TopBar
        title={selected && tab === 'sessions' ? selected.name : current.title}
        icon={current.iconOn}
        onBack={selectedId ? () => setSelectedId(null) : undefined}
        profile={profile}
        onPoints={() => changeTab('points')}
        onRefresh={onRefresh}
        refreshing={refreshing}
      />

      <View style={styles.body2}>{renderBody()}</View>

      <TabBar current={tab} onChange={changeTab} badges={{ sessions: openToJoin.length }} />

      {activeRunId ? (
        <RunDetails
          runId={activeRunId}
          onClose={() => setActiveRunId(null)}
          onChanged={() => {
            fetchDetail(true)
            load('silent')
          }}
        />
      ) : null}
    </View>
  )
}

// ── Styles ────────────────────────────────────────────
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  body2: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 32 },

  // Typo de base
  body: { color: C.muted, fontSize: 15, lineHeight: 22 },
  small: { color: C.muted, fontSize: 13, lineHeight: 19 },
  link: { color: C.primary, fontSize: 14, fontWeight: '700' },
  gap: { marginBottom: 12 },

  // États
  centerState: { flex: 1, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'center', paddingVertical: 28, paddingHorizontal: 16 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyTitle: { color: C.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },

  // Barre du haut
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
    backgroundColor: C.bar,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line,
  },
  topLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, marginRight: 8 },
  topIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: C.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: { flex: 1, color: C.text, fontSize: 19, fontWeight: '800' },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pointsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: C.surface2,
  },
  pointsPillText: { fontSize: 13, fontWeight: '800' },
  pointsPillSep: { width: 1, height: 14, backgroundColor: C.lineStrong, marginHorizontal: 4 },

  // Barre d'onglets
  tabBar: {
    flexDirection: 'row',
    paddingTop: 8,
    backgroundColor: C.bar,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  tabItem: { flex: 1, alignItems: 'center' },
  tabIconWrap: {
    width: 56,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabIconWrapOn: { backgroundColor: 'rgba(139,155,255,0.16)' },
  tabLabel: { color: C.muted, fontSize: 12, fontWeight: '700', marginTop: 3 },
  badge: {
    position: 'absolute',
    top: -2,
    right: 6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: C.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: C.onPrimary, fontSize: 11, fontWeight: '800' },

  // Boutons
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnFilled: { backgroundColor: C.surface2 },
  btn: {
    flexDirection: 'row',
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.lineStrong,
    backgroundColor: C.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimary: { backgroundColor: C.primary, borderColor: C.primary },
  btnDanger: { backgroundColor: 'transparent', borderColor: C.danger },
  btnGhost: { backgroundColor: 'transparent', borderColor: 'transparent', paddingHorizontal: 10 },
  btnOff: { opacity: 0.45 },
  btnText: { fontSize: 14, fontWeight: '800' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 14, gap: 8 },

  // Pastilles et lignes d'info
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 3,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: '700' },
  infoLine: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 10 },
  infoText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600' },

  // Messages
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 12,
    backgroundColor: C.surface,
  },
  noticeText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600' },

  // Sections
  sectionTitleWrap: { marginTop: 28, marginBottom: 12 },
  sectionTitle: { color: C.text, fontSize: 19, lineHeight: 25, fontWeight: '800' },
  sectionHelp: { color: C.muted, fontSize: 14, lineHeight: 20, marginTop: 3 },

  // Cartes
  card: {
    backgroundColor: C.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  cardTitle: { color: C.text, fontSize: 16, lineHeight: 22, fontWeight: '800', flexShrink: 1 },
  twoCols: { flexDirection: 'row', gap: 12 },

  // Accueil
  welcome: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: {
    width: 54,
    height: 54,
    borderRadius: 18,
    backgroundColor: C.surface2,
    borderWidth: 1,
    borderColor: C.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: { color: C.text, fontSize: 22, fontWeight: '800' },
  username: { color: C.text, fontSize: 24, lineHeight: 30, fontWeight: '800' },
  nextCard: { flexDirection: 'row', alignItems: 'center' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: C.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  tileIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(139,155,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  tileLabel: { color: C.text, fontSize: 15, fontWeight: '700' },

  // Parcours
  hierRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  hierIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: 'rgba(139,155,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hierTitle: { color: C.text, fontSize: 15, fontWeight: '800', marginBottom: 1 },
  hierLine: { width: 2, height: 16, marginLeft: 19, marginVertical: 4, backgroundColor: C.lineStrong },

  // Soldes
  walletCard: {
    backgroundColor: C.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
  },
  walletHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  walletIcon: { width: 26, height: 26, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  walletLabel: { color: C.text, fontSize: 13, fontWeight: '700', flexShrink: 1 },
  walletValue: { fontSize: 26, lineHeight: 32, fontWeight: '900', padding: 0, margin: 0, marginBottom: 6 },
  walletValueBig: { fontSize: 40, lineHeight: 48, fontWeight: '900', padding: 0, margin: 0, marginBottom: 6 },

  // Transfert
  swapRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16 },
  sideBox: { flex: 1, backgroundColor: C.bg, borderRadius: 14, padding: 12 },
  sideRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  sideName: { fontSize: 14, fontWeight: '800' },
  sideBalance: { color: C.text, fontSize: 18, fontWeight: '800', marginTop: 2 },
  fieldLabel: { color: C.text, fontSize: 14, fontWeight: '700', marginTop: 18, marginBottom: 8 },
  field: {
    borderWidth: 1,
    borderColor: C.lineStrong,
    borderRadius: 14,
    paddingHorizontal: 14,
    backgroundColor: C.bg,
  },
  fieldInput: { color: C.text, fontSize: 26, fontWeight: '800', paddingVertical: 12 },
  quickRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  quick: {
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: C.surface2,
  },
  quickText: { color: C.text, fontSize: 13, fontWeight: '700' },
  preview: { marginTop: 14, padding: 12, borderRadius: 14, backgroundColor: C.bg },
  previewLine: { fontSize: 15, fontWeight: '800', marginTop: 4 },

  // Filtres
  segment: {
    flexDirection: 'row',
    backgroundColor: C.surface,
    borderRadius: 14,
    padding: 4,
    marginBottom: 12,
  },
  segmentItem: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  segmentItemOn: { backgroundColor: C.surface2 },
  segmentText: { color: C.muted, fontSize: 12, fontWeight: '700' },

  // Sessions
  sessionRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  sessionIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sessionName: { color: C.text, fontSize: 17, fontWeight: '800' },
  detailTitle: { color: C.text, fontSize: 24, lineHeight: 30, fontWeight: '800', marginTop: 10, marginBottom: 6 },
  entryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.bg,
  },
  entryValue: { color: C.active, fontSize: 16, fontWeight: '800', marginTop: 1 },

  // Parties et runs
  partHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  partIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  partTitle: { color: C.text, fontSize: 17, lineHeight: 23, fontWeight: '800' },
  run: { marginTop: 14, padding: 14, borderRadius: 16, backgroundColor: C.surface2 },
  runHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  runIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(139,155,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  runTitle: { color: C.text, fontSize: 15, lineHeight: 21, fontWeight: '800' },
  statsRow: { flexDirection: 'row', marginTop: 12, backgroundColor: C.surface, borderRadius: 12, padding: 10 },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { color: C.text, fontSize: 18, fontWeight: '800' },

  // Historique
  txRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12 },
  txIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  txReason: { color: C.text, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  txAmount: { fontSize: 17, fontWeight: '800' },
  moreLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingTop: 12 },

  // Compte
  faqHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
})
