// components/tabs/index.ts
//
// Registre des jeux (tabs). Le backend envoie l'identifiant du tab choisi
// par l'administrateur pour un run (ex. 'tabs1') ; ce registre le relie
// au composant correspondant.
//
// Pour ajouter un jeu :
//   1. créer components/tabs/tabsN.tsx (composant par défaut, props TabProps)
//   2. l'ajouter ici
//   3. l'ajouter dans AVAILABLE_TABS (backend, handleAdmin.ts)

import type React from 'react'
import type { TabProps } from './types'
import Tabs1 from './tabs1'

export type TabEntry = {
  name:      string
  component: React.ComponentType<TabProps>
}

export const TABS: Record<string, TabEntry> = {
  tabs1: { name: 'Tir 2D multijoueur', component: Tabs1 },
}
