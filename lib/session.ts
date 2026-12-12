// lib/session.ts
//
// Session (tokens) conservée dans AsyncStorage, avec une copie en mémoire
// pour les lectures instantanées.
//
// Installation : npx expo install @react-native-async-storage/async-storage
//
// Utilisation :
//   • await loadSession()  → au démarrage d'un écran, lit le stockage (une seule fois)
//   • getSession()         → lecture immédiate depuis la mémoire
//   • await setSession(s)  → après connexion / refresh
//   • await clearSession() → déconnexion

import AsyncStorage from '@react-native-async-storage/async-storage'

export type Session = {
  access_token:  string
  refresh_token: string
  expires_at?:   number
}

const STORAGE_KEY = 'ebo_session'

let current: Session | null = null
let touched = false // true dès qu'un set/clear a eu lieu : le stockage lu ne doit plus l'écraser
let loading: Promise<void> | null = null

function isValidSession(value: any): value is Session {
  return (
    !!value &&
    typeof value.access_token === 'string' &&
    typeof value.refresh_token === 'string'
  )
}

// Lit le stockage une seule fois, puis renvoie la session en mémoire.
export async function loadSession(): Promise<Session | null> {
  if (!loading) {
    loading = (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY)
        if (raw && !touched) {
          const parsed = JSON.parse(raw)
          if (isValidSession(parsed)) current = parsed
        }
      } catch {
        // stockage illisible : on repart sans session
      }
    })()
  }
  await loading
  return current
}

// Lecture immédiate (mémoire). Appeler loadSession() d'abord au démarrage.
export function getSession(): Session | null {
  return current
}

export async function setSession(session: Session): Promise<void> {
  touched = true
  current = session
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(session))
  } catch {
    // la session reste valable en mémoire pour cette exécution
  }
}

export async function clearSession(): Promise<void> {
  touched = true
  current = null
  try {
    await AsyncStorage.removeItem(STORAGE_KEY)
  } catch {
    // rien à faire
  }
}
