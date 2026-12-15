// =====================================================
// TAB 1 — point d'entrée — components/tabs/tabs1.tsx
//
// Charge le jeu (tabs1Game.tsx, rendu Skia).
//   • mobile : chargement direct
//   • web    : Skia a besoin de CanvasKit (WebAssembly) ; il doit être
//              chargé avant d'afficher le jeu.
//              Préparation : npx setup-skia-web  (copie canvaskit.wasm
//              dans le dossier public de l'application)
// =====================================================

import React from 'react'
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native'
import type { TabProps } from './types'

function Loading() {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color="#FF8A00" size="large" />
    </View>
  )
}

export default function Tabs1(props: TabProps) {
  if (Platform.OS === 'web') {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { WithSkiaWeb } = require('@shopify/react-native-skia/lib/module/web')

    return (
      <WithSkiaWeb
        opts={{ locateFile: (file: string) => `/${file}` }}
        getComponent={() => import('./tabs1Game')}
        componentProps={props}
        fallback={<Loading />}
      />
    )
  }

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Game = require('./tabs1Game').default
  return <Game {...props} />
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    backgroundColor: '#08080E',
    alignItems: 'center',
    justifyContent: 'center',
  },
})
