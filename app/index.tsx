// =====================================================
// ÉCRAN DE PRÉSENTATION — plateforme de jeux de guerre
// Fichier : app/index.tsx (Expo Router)
// Si une session existe déjà (AsyncStorage) → redirection auto vers /home
// Dépendances déjà présentes : react-native-reanimated,
// expo-linear-gradient, expo-router, react-native-safe-area-context
// =====================================================

import React, { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Text,
  View,
  Pressable,
  StyleSheet,
  useWindowDimensions,
} from 'react-native'
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedScrollHandler,
  interpolate,
  Extrapolation,
  withRepeat,
  withSequence,
  withTiming,
  withDelay,
  Easing,
  FadeInDown,
  FadeIn,
  SharedValue,
} from 'react-native-reanimated'
import { LinearGradient } from 'expo-linear-gradient'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { loadSession } from '../lib/session'

// ── Palette ───────────────────────────────────────────
const COLORS = {
  bg:      '#08080E',
  text:    '#F4EFE6',
  muted:   '#9A94A8',
  line:    'rgba(255,255,255,0.12)',
  red:     '#E5383B',
  orange:  '#FF8A00',
  gold:    '#FFD166',
}

// ── Contenu ───────────────────────────────────────────
const STEPS = [
  { n: '01', title: 'Crée ton guerrier',        text: 'Choisis ton profil et entre dans l’arène.' },
  { n: '02', title: 'Mène la guerre',           text: 'Affronte d’autres joueurs dans des jeux amusants et techniques.' },
  { n: '03', title: 'Gagne des points',         text: 'Chaque victoire et chaque stratégie réussie te rapporte des points.' },
  { n: '04', title: 'Transforme-les en argent', text: 'Tes points se convertissent en argent. Plus tu progresses, plus tu gagnes.' },
]

const GAMES = [
  { icon: '⚔️', title: 'Batailles tactiques',      text: 'Place tes troupes, anticipe ton adversaire, prends l’avantage.' },
  { icon: '🧠', title: 'Défis techniques',         text: 'Réflexion, précision et sang-froid : la tête compte autant que la force.' },
  { icon: '🏆', title: 'Classements et tournois',  text: 'Grimpe dans le rang des guerriers et affronte les meilleurs.' },
  { icon: '😄', title: 'Le plaisir avant tout',    text: 'Des parties rythmées, accessibles, faites pour s’amuser.' },
]

// ── Apparition liée au défilement ─────────────────────
function Reveal({
  scrollY,
  children,
}: {
  scrollY: SharedValue<number>
  children: React.ReactNode
}) {
  const { height } = useWindowDimensions()
  const top = useSharedValue(100000)

  const style = useAnimatedStyle(() => {
    const start = top.value - height
    const p = interpolate(
      scrollY.value,
      [start + 40, start + 160],
      [0, 1],
      Extrapolation.CLAMP
    )
    return {
      opacity: p,
      transform: [{ translateY: (1 - p) * 28 }],
    }
  })

  return (
    <Animated.View
      onLayout={(e) => {
        top.value = e.nativeEvent.layout.y
      }}
      style={style}
    >
      {children}
    </Animated.View>
  )
}

// ── Bouton avec halo pulsant ──────────────────────────
function CtaButton({ label, onPress }: { label: string; onPress: () => void }) {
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
      <Pressable onPress={onPress}>
        <LinearGradient
          colors={[COLORS.red, COLORS.orange]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.ctaButton}
        >
          <Text style={styles.ctaText}>{label}</Text>
        </LinearGradient>
      </Pressable>
    </View>
  )
}

// ── Écran ─────────────────────────────────────────────
export default function PresentationScreen() {
  const insets  = useSafeAreaInsets()
  const router  = useRouter()
  const scrollY = useSharedValue(0)

  // true tant qu'on ne sait pas s'il existe une session
  const [checking, setChecking] = useState(true)

  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y
  })

  // Emblème flottant
  const float = useSharedValue(0)
  // Barre de progression points → argent
  const fill = useSharedValue(15)

  useEffect(() => {
    float.value = withRepeat(
      withSequence(
        withTiming(-10, { duration: 1800, easing: Easing.inOut(Easing.quad) }),
        withTiming(0,   { duration: 1800, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    )
    fill.value = withRepeat(
      withSequence(
        withTiming(100, { duration: 2600, easing: Easing.out(Easing.cubic) }),
        withDelay(700, withTiming(15, { duration: 0 }))
      ),
      -1,
      false
    )
  }, [float, fill])

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: float.value }],
  }))

  const fillStyle = useAnimatedStyle(() => ({
    width: `${fill.value}%`,
  }))

  // Session déjà présente → direct au home, sinon on affiche la présentation
  useEffect(() => {
    let active = true
    loadSession().then((session) => {
      if (!active) return
      if (session) router.replace('/home' as any)
      else setChecking(false)
    })
    return () => {
      active = false
    }
  }, [router])

  const goJoin = () => router.push('/login' as any)

  // Écran d'attente (évite d'afficher la présentation avant la redirection)
  if (checking) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator color={COLORS.orange} size="large" />
      </View>
    )
  }

  return (
    <View style={styles.root}>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 48,
        }}
      >
        {/* ── HERO ───────────────────────────────── */}
        <View style={styles.hero}>
          <Animated.View entering={FadeIn.duration(800)} style={[styles.emblemWrap, floatStyle]}>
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

          <Animated.Text entering={FadeInDown.delay(150).duration(700)} style={styles.eyebrow}>
            PLATEFORME DE JEUX STRATÉGIQUES
          </Animated.Text>

          <Animated.Text entering={FadeInDown.delay(300).duration(700)} style={styles.title}>
            Deviens un guerrier.{'\n'}Gagne des points.{'\n'}Encaisse.
          </Animated.Text>

          <Animated.Text entering={FadeInDown.delay(450).duration(700)} style={styles.subtitle}>
            Des jeux amusants et techniques où tu simules la guerre. Tes victoires te rapportent des points, et tes points deviennent de l’argent.
          </Animated.Text>

          <Animated.View entering={FadeInDown.delay(600).duration(700)}>
            <CtaButton label="Rejoindre la bataille" onPress={goJoin} />
          </Animated.View>
        </View>

        {/* ── COMMENT ÇA MARCHE ──────────────────── */}
        <Reveal scrollY={scrollY}>
          <View style={styles.band}>
            <Text style={styles.sectionLabel}>COMMENT ÇA MARCHE</Text>
            {STEPS.map((s) => (
              <View key={s.n} style={styles.stepBlock}>
                <Text style={styles.stepNumber}>{s.n}</Text>
                <Text style={styles.stepTitle}>{s.title}</Text>
                <Text style={styles.stepText}>{s.text}</Text>
              </View>
            ))}
          </View>
        </Reveal>

        {/* ── POINTS → ARGENT ────────────────────── */}
        <Reveal scrollY={scrollY}>
          <LinearGradient
            colors={['rgba(229,56,59,0.28)', 'rgba(255,138,0,0.18)', 'rgba(255,209,102,0.10)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.convertBand}
          >
            <Text style={styles.sectionLabel}>DES POINTS À L’ARGENT</Text>
            <Text style={styles.convertBig}>POINTS</Text>
            <View style={styles.track}>
              <Animated.View style={[styles.fillWrap, fillStyle]}>
                <LinearGradient
                  colors={[COLORS.red, COLORS.orange, COLORS.gold]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.fillBar}
                />
              </Animated.View>
            </View>
            <Text style={[styles.convertBig, styles.convertGold]}>ARGENT 💰</Text>
            <Text style={styles.convertText}>
              Chaque combat gagné fait grimper ta jauge. Plus tu es bon, plus tes points valent cher.
            </Text>
          </LinearGradient>
        </Reveal>

        {/* ── ARSENAL DE JEUX ────────────────────── */}
        <Reveal scrollY={scrollY}>
          <View style={styles.band}>
            <Text style={styles.sectionLabel}>TON ARSENAL DE JEUX</Text>
            {GAMES.map((g) => (
              <View key={g.title} style={styles.gameBlock}>
                <Text style={styles.gameIcon}>{g.icon}</Text>
                <Text style={styles.gameTitle}>{g.title}</Text>
                <Text style={styles.gameText}>{g.text}</Text>
              </View>
            ))}
          </View>
        </Reveal>

        {/* ── APPEL FINAL ────────────────────────── */}
        <Reveal scrollY={scrollY}>
          <View style={styles.finalBand}>
            <Text style={styles.finalTitle}>La guerre commence maintenant.</Text>
            <Text style={styles.finalText}>
              Rejoins la plateforme, prends les armes et fais parler ta stratégie.
            </Text>
            <CtaButton label="Je deviens guerrier" onPress={goJoin} />
            <Text style={styles.disclaimer}>
              Les gains dépendent de tes performances et ne sont pas garantis.
            </Text>
          </View>
        </Reveal>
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
  splash: {
    flex: 1,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Hero
  hero: {
    paddingHorizontal: 24,
    paddingBottom: 48,
    alignItems: 'center',
  },
  emblemWrap: {
    marginBottom: 28,
  },
  emblemRing: {
    padding: 3,
    borderRadius: 999,
  },
  emblemInner: {
    padding: 26,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
  },
  emblemEmoji: {
    width: 64,
    fontSize: 54,
    lineHeight: 64,
    textAlign: 'center',
  },
  eyebrow: {
    color: COLORS.orange,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2.5,
    textAlign: 'center',
    marginBottom: 16,
  },
  title: {
    color: COLORS.text,
    fontSize: 34,
    lineHeight: 42,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 18,
  },
  subtitle: {
    color: COLORS.muted,
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
    marginBottom: 32,
  },

  // Bouton
  ctaWrap: {
    alignSelf: 'center',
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
  ctaText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.5,
  },

  // Bandes pleine largeur
  band: {
    paddingHorizontal: 24,
    paddingVertical: 40,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  sectionLabel: {
    color: COLORS.orange,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2.5,
    marginBottom: 24,
  },

  // Étapes
  stepBlock: {
    paddingVertical: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  stepNumber: {
    color: COLORS.gold,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 6,
  },
  stepTitle: {
    color: COLORS.text,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
    marginBottom: 6,
  },
  stepText: {
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 22,
  },

  // Points → argent
  convertBand: {
    paddingHorizontal: 24,
    paddingVertical: 44,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
  },
  convertBig: {
    color: COLORS.text,
    fontSize: 40,
    lineHeight: 46,
    fontWeight: '900',
    letterSpacing: 1,
  },
  convertGold: {
    color: COLORS.gold,
  },
  track: {
    marginVertical: 18,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.10)',
    overflow: 'hidden',
  },
  fillWrap: {
    borderRadius: 999,
    overflow: 'hidden',
  },
  fillBar: {
    paddingVertical: 3,
  },
  convertText: {
    color: COLORS.text,
    fontSize: 15,
    lineHeight: 22,
    marginTop: 18,
    opacity: 0.85,
  },

  // Jeux
  gameBlock: {
    paddingVertical: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  gameIcon: {
    fontSize: 28,
    lineHeight: 36,
    marginBottom: 6,
  },
  gameTitle: {
    color: COLORS.text,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '800',
    marginBottom: 6,
  },
  gameText: {
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 22,
  },

  // Final
  finalBand: {
    paddingHorizontal: 24,
    paddingTop: 48,
    paddingBottom: 24,
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  finalTitle: {
    color: COLORS.text,
    fontSize: 28,
    lineHeight: 36,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 12,
  },
  finalText: {
    color: COLORS.muted,
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
    marginBottom: 28,
  },
  disclaimer: {
    color: COLORS.muted,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 24,
    opacity: 0.7,
  },
})
