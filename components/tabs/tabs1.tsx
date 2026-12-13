// =====================================================
// TAB 1 — TIR 2D MULTIJOUEUR — components/tabs/tabs1.tsx
//
// Pour le moment : écran d'informations sur le jeu.
// Le moteur de jeu (serveur) et l'affichage temps réel viendront ensuite :
// le serveur sera l'unique autorité (positions, tirs, collisions, dégâts,
// éliminations, points) ; ce composant n'enverra que les intentions du
// joueur et affichera l'état reçu.
// =====================================================

import React, { useEffect } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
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
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { TabProps } from './types'

const COLORS = {
  bg:     '#08080E',
  text:   '#F4EFE6',
  muted:  '#9A94A8',
  line:   'rgba(255,255,255,0.12)',
  red:    '#E5383B',
  orange: '#FF8A00',
  gold:   '#FFD166',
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

const CONTROLS = [
  { title: 'Déplacement', text: 'Tu indiques la direction dans laquelle tu veux avancer.' },
  { title: 'Visée',       text: 'Tu choisis la direction de ton tir.' },
  { title: 'Tir',         text: 'Tu demandes un tir : le serveur calcule si tu touches.' },
]

export default function Tabs1({ runName, stakePoints, onClose }: TabProps) {
  const insets = useSafeAreaInsets()

  // Animations : emblème flottant et nombre de points en jeu qui pulse
  const float = useSharedValue(0)
  const pulse = useSharedValue(0)

  useEffect(() => {
    float.value = withRepeat(
      withSequence(
        withTiming(-8, { duration: 1800, easing: Easing.inOut(Easing.quad) }),
        withTiming(0,  { duration: 1800, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    )
    pulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.quad) }),
        withTiming(0, { duration: 1500, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    )
  }, [float, pulse])

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: float.value }],
  }))

  const stakeStyle = useAnimatedStyle(() => ({
    opacity: 0.75 + pulse.value * 0.25,
    transform: [{ scale: 0.99 + pulse.value * 0.03 }],
  }))

  return (
    <View style={styles.root}>
      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingBottom: insets.bottom + 48,
        }}
      >
        {/* ── Retour ─────────────────────────────── */}
        <Pressable onPress={onClose} style={styles.back}>
          <Text style={styles.backText}>← Retour au run</Text>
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
                <Text style={styles.emblemEmoji}>🎯</Text>
              </View>
            </LinearGradient>
          </Animated.View>

          <Animated.Text entering={FadeInDown.delay(100).duration(500)} style={styles.eyebrow}>
            TIR 2D · TEMPS RÉEL
          </Animated.Text>
          <Animated.Text entering={FadeInDown.delay(200).duration(500)} style={styles.title}>
            Tir 2D multijoueur
          </Animated.Text>
          <Animated.Text entering={FadeInDown.delay(300).duration(500)} style={styles.subtitle}>
            {runName}
          </Animated.Text>
        </View>

        {/* ── Le jeu ─────────────────────────────── */}
        <Animated.View entering={FadeInDown.delay(350).duration(500)} style={styles.band}>
          <Text style={styles.sectionLabel}>LE JEU</Text>
          <Text style={styles.bodyText}>
            Un jeu de tir en deux dimensions, en temps réel. Plusieurs joueurs sont connectés en même
            temps dans la même manche et s’affrontent sur une carte avec des murs et des obstacles.
          </Text>
        </Animated.View>

        {/* ── Points en jeu ──────────────────────── */}
        <Animated.View entering={FadeInDown.delay(450).duration(500)} style={styles.stakeWrap}>
          <LinearGradient
            colors={['rgba(229,56,59,0.26)', 'rgba(255,138,0,0.16)', 'rgba(255,209,102,0.08)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.stakeBand}
          >
            <Text style={styles.sectionLabel}>POINTS EN JEU</Text>
            <Animated.Text style={[styles.stakeNumber, stakeStyle]}>
              {formatNumber(stakePoints)}
            </Animated.Text>
            <Text style={styles.stakeText}>
              {stakePoints > 0
                ? `Chaque balle que tu reçois te débite ${formatNumber(stakePoints)} points actifs. Chaque adversaire que tu touches te rapporte ${formatNumber(stakePoints)} points.`
                : 'Aucun point n’est en jeu sur ce run.'}
            </Text>
          </LinearGradient>
        </Animated.View>

        {/* ── Commandes ──────────────────────────── */}
        <Animated.View entering={FadeInDown.delay(550).duration(500)} style={styles.band}>
          <Text style={styles.sectionLabel}>COMMENT ON JOUE</Text>
          {CONTROLS.map((c) => (
            <View key={c.title} style={styles.item}>
              <Text style={styles.itemTitle}>{c.title}</Text>
              <Text style={styles.bodyText}>{c.text}</Text>
            </View>
          ))}
        </Animated.View>

        {/* ── Le serveur arbitre ─────────────────── */}
        <Animated.View entering={FadeInDown.delay(650).duration(500)} style={styles.band}>
          <Text style={styles.sectionLabel}>LE SERVEUR ARBITRE</Text>
          <Text style={styles.bodyText}>
            Tout est décidé par le serveur : positions, collisions, tirs, éliminations et points. Ton
            appareil n’envoie que tes intentions et affiche l’état du jeu qu’il reçoit.
          </Text>
        </Animated.View>

        {/* ── Bientôt ────────────────────────────── */}
        <Animated.View entering={FadeInDown.delay(750).duration(500)} style={styles.band}>
          <Text style={styles.sectionLabel}>BIENTÔT</Text>
          <View style={styles.soon}>
            <Text style={styles.soonText}>
              Le combat en temps réel sera disponible prochainement. Cet écran présente pour
              l’instant le jeu et ses règles.
            </Text>
          </View>
        </Animated.View>
      </Animated.ScrollView>
    </View>
  )
}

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
  eyebrow: {
    color: COLORS.orange,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2.5,
    textAlign: 'center',
    marginBottom: 10,
  },
  title: {
    color: COLORS.text,
    fontSize: 30,
    lineHeight: 38,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },

  // Bandes
  band: {
    paddingHorizontal: 24,
    paddingTop: 36,
  },
  sectionLabel: {
    color: COLORS.orange,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2.5,
    marginBottom: 12,
  },
  bodyText: {
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 22,
  },

  // Points en jeu
  stakeWrap: {
    marginTop: 36,
  },
  stakeBand: {
    paddingHorizontal: 24,
    paddingVertical: 36,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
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

  // Commandes
  item: {
    paddingVertical: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  itemTitle: {
    color: COLORS.text,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '800',
    marginBottom: 4,
  },

  // Bientôt
  soon: {
    paddingVertical: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
  },
  soonText: {
    color: COLORS.gold,
    fontSize: 14,
    lineHeight: 22,
    fontWeight: '700',
  },
})
