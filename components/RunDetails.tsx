// =====================================================
// COMPOSANT RUN — components/RunDetails.tsx
//
// Enfant de l'écran home : ouvert au clic sur un run.
// Il récupère lui-même les informations du run ciblé (action get_run
// de la route /home) puis les affiche. C'est ici que le jeu sera chargé
// (voir la zone « LE JEU » plus bas).
//
// Usage (dans le parent) :
//   <RunDetails runId={id} onClose={() => ...} onChanged={() => ...} />
// =====================================================

import React, { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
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
import { TABS } from './tabs'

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

const LOGIN_ROUTE = '/login'
const TIMEOUT_MS  = 30_000

// ── Types ─────────────────────────────────────────────
type StatusKind = 'draft' | 'open' | 'closed' | 'finished'

type RunInfo = {
  success: true
  run: {
    id:           string
    run_number:   number
    name:         string
    description:  string | null
    status:       StatusKind
    stake_points: number
    tab:          string | null
  }
  part: {
    id:                    string
    part_number:           number
    name:                  string
    status:                'locked' | 'open' | 'closed'
    minimum_active_points: number
  }
  session: {
    id:     string
    name:   string
    status: StatusKind
  }
  my_part_status: 'pending' | 'eligible' | 'blocked' | 'admitted' | null
  me: {
    status: 'registered' | 'playing' | 'completed' | 'eliminated'
    score:  number
    kills:  number
    deaths: number
  } | null
}

type ApiResult<T> =
  | { ok: true;  data: T }
  | { ok: false; status: number; error: string }

type Props = {
  runId:      string
  onClose:    () => void
  onChanged?: () => void
}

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
  const s = String(Math.max(0, Math.round(n)))
  let out = ''
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ' '
    out += s[i]
  }
  return out
}

const STATUS_LABEL: Record<StatusKind, string> = {
  open:     'OUVERT',
  closed:   'FERMÉ',
  finished: 'TERMINÉ',
  draft:    'BROUILLON',
}

const STATUS_COLOR: Record<StatusKind, string> = {
  open:     COLORS.ok,
  closed:   COLORS.orange,
  finished: COLORS.muted,
  draft:    COLORS.muted,
}

const MY_STATUS_LABEL: Record<NonNullable<RunInfo['me']>['status'], string> = {
  registered: 'Inscrit',
  playing:    'En cours',
  completed:  'Terminé',
  eliminated: 'Éliminé',
}

// ── Composant ─────────────────────────────────────────
export default function RunDetails({ runId, onClose, onChanged }: Props) {
  const insets = useSafeAreaInsets()
  const router = useRouter()

  const [info, setInfo]             = useState<RunInfo | null>(null)
  const [loading, setLoading]       = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError]           = useState<string | null>(null)
  const [registering, setRegistering] = useState(false)
  const [inGame, setInGame]         = useState(false)
  const [message, setMessage]       = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  // Animation du nombre de points en jeu
  const pulse = useSharedValue(0)

  useEffect(() => {
    pulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.quad) }),
        withTiming(0, { duration: 1500, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    )
  }, [pulse])

  const stakeStyle = useAnimatedStyle(() => ({
    opacity: 0.75 + pulse.value * 0.25,
    transform: [{ scale: 0.99 + pulse.value * 0.03 }],
  }))

  // Requête authentifiée : token ajouté, un refresh puis un seul nouvel essai sur 401.
  // Renvoie null si la session est perdue (retour à la connexion déclenché).
  const authed = useCallback(
    async function <T>(body: Record<string, unknown>): Promise<ApiResult<T> | null> {
      const s = await loadSession()
      if (!s) {
        onClose()
        router.replace(LOGIN_ROUTE as any)
        return null
      }

      let r = await request<T>('/home', body, s.access_token)

      if (!r.ok && r.status === 401) {
        const token = await refreshTokens()
        if (!token) {
          await clearSession()
          onClose()
          router.replace(LOGIN_ROUTE as any)
          return null
        }
        r = await request<T>('/home', body, token)
      }

      return r
    },
    [onClose, router]
  )

  const load = useCallback(
    async (isRefresh: boolean) => {
      if (!isRefresh) setLoading(true)
      setError(null)

      const r = await authed<RunInfo>({ action: 'get_run', run_id: runId })
      if (!r) return

      if (r.ok) setInfo(r.data)
      else setError(r.error)

      setLoading(false)
      setRefreshing(false)
    },
    [authed, runId]
  )

  useEffect(() => {
    load(false)
  }, [load])

  const onRefresh = () => {
    setRefreshing(true)
    setMessage(null)
    load(true)
  }

  const register = async () => {
    if (registering) return
    setMessage(null)
    setRegistering(true)

    const r = await authed<{ success: true }>({ action: 'register_run', run_id: runId })
    setRegistering(false)
    if (!r) return

    if (!r.ok) {
      setMessage({ kind: 'error', text: r.error })
      await load(true)
      return
    }

    setMessage({ kind: 'ok', text: 'Inscription au run confirmée.' })
    await load(true)
    onChanged?.()
  }

  // Jeu (tab) choisi par l'administrateur pour ce run
  const tabEntry = info?.run.tab ? TABS[info.run.tab] : undefined
  const TabComponent = tabEntry?.component

  // Entrée possible : run ouvert et joueur inscrit
  const canEnter =
    !!info &&
    info.run.status === 'open' &&
    info.me !== null &&
    (info.me.status === 'registered' || info.me.status === 'playing')

  const canRegister =
    !!info &&
    info.run.status === 'open' &&
    info.my_part_status === 'admitted' &&
    info.me === null

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={() => (inGame ? setInGame(false) : onClose())}
      statusBarTranslucent
    >
      {inGame && TabComponent && info ? (
        <TabComponent
          runId={info.run.id}
          runName={info.run.name}
          stakePoints={info.run.stake_points}
          onClose={() => setInGame(false)}
        />
      ) : (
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
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom + 48,
          }}
        >
          {/* ── Retour ─────────────────────────────── */}
          <Pressable onPress={onClose} style={styles.back}>
            <Text style={styles.backText}>← Retour</Text>
          </Pressable>

          {/* ── Chargement ─────────────────────────── */}
          {loading && !info ? (
            <Animated.View entering={FadeIn.duration(300)} style={styles.stateBand}>
              <ActivityIndicator color={COLORS.orange} size="large" />
              <Text style={styles.stateText}>Chargement du run…</Text>
            </Animated.View>
          ) : null}

          {/* ── Erreur ─────────────────────────────── */}
          {!loading && error && !info ? (
            <Animated.View entering={FadeIn.duration(300)} style={styles.stateBand}>
              <Text style={styles.errorText}>{error}</Text>
              <Pressable onPress={() => load(false)} style={styles.retry}>
                <Text style={styles.retryText}>Réessayer</Text>
              </Pressable>
            </Animated.View>
          ) : null}

          {info ? (
            <>
              {/* ── En-tête ────────────────────────── */}
              <Animated.View entering={FadeInDown.duration(500)} style={styles.header}>
                <Text style={styles.eyebrow}>
                  RUN {info.run.run_number} ·{' '}
                  <Text style={{ color: STATUS_COLOR[info.run.status] }}>
                    {STATUS_LABEL[info.run.status]}
                  </Text>
                </Text>
                <Text style={styles.title}>{info.run.name}</Text>
                <Text style={styles.context}>
                  {info.session.name}   ·   Partie {info.part.part_number} — {info.part.name}
                </Text>
              </Animated.View>

              {/* ── Points en jeu ──────────────────── */}
              <Animated.View entering={FadeInDown.delay(150).duration(500)}>
                <LinearGradient
                  colors={['rgba(229,56,59,0.26)', 'rgba(255,138,0,0.16)', 'rgba(255,209,102,0.08)']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.stakeBand}
                >
                  <Text style={styles.sectionLabel}>POINTS EN JEU</Text>
                  <Animated.Text style={[styles.stakeNumber, stakeStyle]}>
                    {formatNumber(info.run.stake_points)}
                  </Animated.Text>
                  <Text style={styles.stakeText}>
                    {info.run.stake_points > 0
                      ? `Chaque balle que tu reçois te débite ${formatNumber(info.run.stake_points)} points actifs. Chaque adversaire que tu touches te rapporte ${formatNumber(info.run.stake_points)} points.`
                      : 'Aucun point n’est en jeu sur ce run.'}
                  </Text>
                </LinearGradient>
              </Animated.View>

              {/* ── Description ────────────────────── */}
              {info.run.description ? (
                <Animated.View entering={FadeInDown.delay(250).duration(500)} style={styles.band}>
                  <Text style={styles.sectionLabel}>DESCRIPTION</Text>
                  <Text style={styles.bodyText}>{info.run.description}</Text>
                </Animated.View>
              ) : null}

              {/* ── Ton statut ─────────────────────── */}
              <Animated.View entering={FadeInDown.delay(350).duration(500)} style={styles.band}>
                <Text style={styles.sectionLabel}>TON STATUT</Text>

                {info.me ? (
                  <>
                    <Text style={styles.myOk}>● {MY_STATUS_LABEL[info.me.status]}</Text>
                    {info.me.status !== 'registered' ? (
                      <Text style={styles.bodyText}>
                        Score : {formatNumber(info.me.score)}   ·   Kills : {info.me.kills}   ·   Deaths : {info.me.deaths}
                      </Text>
                    ) : null}
                  </>
                ) : (
                  <Text style={styles.bodyText}>Tu n’es pas encore inscrit à ce run.</Text>
                )}

                {message ? (
                  <Text style={message.kind === 'ok' ? styles.messageOk : styles.messageError}>
                    {message.text}
                  </Text>
                ) : null}

                {canRegister ? (
                  <Pressable onPress={register} disabled={registering} style={styles.registerWrap}>
                    <LinearGradient
                      colors={[COLORS.red, COLORS.orange]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={[styles.registerButton, registering && styles.registerLoading]}
                    >
                      {registering ? (
                        <ActivityIndicator color="#FFFFFF" />
                      ) : (
                        <Text style={styles.registerText}>S’inscrire au run</Text>
                      )}
                    </LinearGradient>
                  </Pressable>
                ) : null}

                {info.run.status === 'open' && info.my_part_status !== 'admitted' && !info.me ? (
                  <Text style={styles.hint}>
                    Entre d’abord dans la partie depuis l’accueil pour t’inscrire à ce run.
                  </Text>
                ) : null}
              </Animated.View>

              {/* ── LE JEU ─────────────────────────── */}
              <Animated.View entering={FadeInDown.delay(450).duration(500)} style={styles.band}>
                <Text style={styles.sectionLabel}>LE JEU</Text>

                {!info.run.tab ? (
                  <Text style={styles.bodyText}>
                    Aucun jeu n’a encore été défini pour ce run.
                  </Text>
                ) : !tabEntry ? (
                  <Text style={styles.bodyText}>
                    Ce jeu n’est pas disponible dans cette version de l’application.
                  </Text>
                ) : (
                  <>
                    <Text style={styles.gameName}>{tabEntry.name}</Text>

                    {canEnter ? (
                      <Pressable onPress={() => setInGame(true)} style={styles.registerWrap}>
                        <LinearGradient
                          colors={[COLORS.red, COLORS.orange]}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={styles.registerButton}
                        >
                          <Text style={styles.registerText}>Entrer</Text>
                        </LinearGradient>
                      </Pressable>
                    ) : (
                      <Text style={styles.hint}>
                        {info.run.status !== 'open'
                          ? 'Ce run n’est pas ouvert.'
                          : !info.me
                            ? 'Inscris-toi au run pour pouvoir entrer.'
                            : 'Entrée indisponible pour ton statut actuel.'}
                      </Text>
                    )}
                  </>
                )}
              </Animated.View>
            </>
          ) : null}
        </Animated.ScrollView>
      </View>
      )}
    </Modal>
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

  // En-tête
  header: {
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 32,
  },
  eyebrow: {
    color: COLORS.orange,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2.5,
    marginBottom: 8,
  },
  title: {
    color: COLORS.text,
    fontSize: 32,
    lineHeight: 40,
    fontWeight: '800',
    marginBottom: 10,
  },
  context: {
    color: COLORS.muted,
    fontSize: 14,
    lineHeight: 20,
  },

  // Points en jeu
  stakeBand: {
    paddingHorizontal: 24,
    paddingVertical: 36,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
  },
  sectionLabel: {
    color: COLORS.orange,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2.5,
    marginBottom: 12,
  },
  stakeNumber: {
    color: COLORS.text,
    fontSize: 56,
    lineHeight: 64,
    fontWeight: '900',
    marginBottom: 12,
  },
  stakeText: {
    color: COLORS.text,
    fontSize: 15,
    lineHeight: 22,
    opacity: 0.85,
  },

  // Bandes
  band: {
    paddingHorizontal: 24,
    paddingTop: 40,
  },
  bodyText: {
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 22,
  },
  myOk: {
    color: COLORS.ok,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '800',
    marginBottom: 6,
  },
  hint: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 20,
    marginTop: 12,
    opacity: 0.85,
  },
  messageOk: {
    color: COLORS.ok,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    marginTop: 12,
  },
  messageError: {
    color: COLORS.error,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    marginTop: 12,
  },

  // Inscription
  registerWrap: {
    marginTop: 18,
  },
  registerButton: {
    paddingVertical: 15,
    paddingHorizontal: 28,
    borderRadius: 999,
    alignItems: 'center',
  },
  registerLoading: {
    opacity: 0.8,
  },
  registerText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.5,
  },

  gameName: {
    color: COLORS.text,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '800',
  },

  // Zone du jeu
  gameZone: {
    paddingVertical: 48,
    paddingHorizontal: 16,
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
  },
  gamePlaceholder: {
    color: COLORS.muted,
    fontSize: 15,
    textAlign: 'center',
  },
})
