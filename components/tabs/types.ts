// components/tabs/types.ts
//
// Contrat commun à tous les jeux (tabs). Chaque fichier tabsN.tsx
// exporte par défaut un composant qui reçoit ces propriétés.

export type TabProps = {
  runId:        string
  runName:      string
  stakePoints:  number
  // Retour à l'écran d'informations du run
  onClose:      () => void
}
