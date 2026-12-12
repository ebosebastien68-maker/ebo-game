// =====================================================
// ÉCRAN HOME — app/home.tsx (Expo Router)
// Dépendances déjà présentes : react-native-reanimated,
// expo-linear-gradient, expo-router, react-native-safe-area-context
// Appelle la route /home du backend (action get_home)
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

type SessionItem = {
  id:                    string
  name:                  string
  description:           string | null
  entry_points_required: number
  status:                'draft' | 'open' | 'closed' | 'finished'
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

const STATUS_LABEL: Record<SessionItem['status'], string> = {
  open:     'OUVERTE',
  closed:   'FERMÉE',
  finished: 'TERMINÉE',
  draft:    'BROUILLON',
}

const STATUS_COLOR: Record<SessionItem['status'], string> = {
  open:     COLORS.ok,
  closed:   COLORS.orange,
  finished: COLORS.muted,
  draft:    COLORS.muted,
}

const STATUS_ORDER: Record<SessionItem['status'], number> = {
  open: 0, closed: 1, finished: 2, draft: 3,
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

// ── Écran ─────────────────────────────────────────────
export default function HomeScreen() {
  const insets = useSafeAreaInsets()
  const router = useRouter()

  const [data, setData]             = useState<HomeData | null>(null)
  const [loading, setLoading]       = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError]           = useState<string | null>(null)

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

  const load = useCallback(
    async (isRefresh: boolean) => {
      const s = await loadSession()
      if (!s) {
        router.replace(LOGIN_ROUTE as any)
        return
      }

      if (!isRefresh) setLoading(true)
      setError(null)

      let r = await request<HomeData>('/home', { action: 'get_home' }, s.access_token)

      // Token expiré : un refresh puis un seul nouvel essai
      if (!r.ok && r.status === 401) {
        const token = await refreshTokens()
        if (!token) {
          await goLogin()
          return
        }
        r = await request<HomeData>('/home', { action: 'get_home' }, token)
      }

      if (r.ok) setData(r.data)
      else setError(r.error)

      setLoading(false)
      setRefreshing(false)
    },
    [router, goLogin]
  )

  useEffect(() => {
    load(false)
  }, [load])

  const onRefresh = () => {
    setRefreshing(true)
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

  const profile  = data?.profile
  const isSupreme = profile?.role === 'supreme'
  const sessions = data
    ? [...data.sessions].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status])
    : []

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
              </LinearGradient>
            </Animated.View>

            {/* ── Sessions ───────────────────────── */}
            <Animated.View entering={FadeInDown.delay(300).duration(600)} style={styles.band}>
              <Text style={styles.sectionLabel}>SESSIONS DE JEU</Text>

              {sessions.length === 0 ? (
                <Text style={styles.emptyText}>Aucune session pour le moment.</Text>
              ) : (
                sessions.map((s) => (
                  <View key={s.id} style={styles.item}>
                    <Text style={styles.itemMeta}>
                      <Text style={{ color: STATUS_COLOR[s.status] }}>{STATUS_LABEL[s.status]}</Text>
                      {s.admitted ? <Text style={{ color: COLORS.gold }}>{'   ·   ADMIS'}</Text> : null}
                    </Text>
                    <Text style={styles.itemTitle}>{s.name}</Text>
                    {s.description ? (
                      <Text style={styles.itemText} numberOfLines={2}>{s.description}</Text>
                    ) : null}
                    <Text style={styles.itemEntry}>
                      {s.entry_points_required > 0
                        ? `Entrée : ${formatNumber(s.entry_points_required)} points`
                        : 'Entrée gratuite'}
                    </Text>
                  </View>
                ))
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
