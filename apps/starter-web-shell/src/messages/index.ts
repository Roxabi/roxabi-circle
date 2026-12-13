import { createReactI18n } from '@kit/i18n/react'
import { identity } from '../identity/identity'
import { en } from './en'
import { fr } from './fr'

/** Catalog keys are the locales. Keep one catalog to hide the language switcher. */
const catalogs = { en, fr }

export type Locale = keyof typeof catalogs

/** Native names shown by the language switcher. */
export const localeLabels: Record<Locale, string> = { en: 'English', fr: 'Français' }

export const { LocaleProvider, useLocale } = createReactI18n({
  catalogs,
  defaultLocale: 'en',
  storageKey: identity.storageKeys.locale,
})
