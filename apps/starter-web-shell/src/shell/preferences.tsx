import {
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  LocaleSwitcher,
  SegmentedControl,
  type Theme,
  useTheme,
} from '@kit/ui'
import { type Locale, localeLabels, useLocale } from '../messages'
import type { Messages } from '../messages/en'

const themes: readonly Theme[] = ['light', 'dark', 'system']

function themeLabel(m: Messages, theme: Theme) {
  return theme === 'light' ? m.themeLight : theme === 'dark' ? m.themeDark : m.themeSystem
}

function isTheme(value: string): value is Theme {
  return (themes as readonly string[]).includes(value)
}

/** Theme and language choices for the user menu. */
export function PreferenceMenuItems() {
  const { m, locale, locales, setLocale } = useLocale()
  const { theme, setTheme } = useTheme()
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>{m.theme}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value: string) => {
            if (isTheme(value)) setTheme(value)
          }}
        >
          {themes.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              {themeLabel(m, option)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      {locales.length > 1 ? (
        <DropdownMenuGroup>
          <DropdownMenuLabel>{m.language}</DropdownMenuLabel>
          <LocaleSwitcher<Locale>
            variant="menu"
            locales={locales}
            value={locale}
            onChange={setLocale}
            labels={localeLabels}
          />
        </DropdownMenuGroup>
      ) : null}
    </>
  )
}

/** Theme and language controls for pages outside the shell, such as sign-in. */
export function PreferenceBar() {
  const { m, locale, locales, setLocale } = useLocale()
  const { theme, setTheme } = useTheme()
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <SegmentedControl
        label={m.theme}
        value={theme}
        onValueChange={(value) => {
          if (isTheme(value)) setTheme(value)
        }}
        items={themes.map((option) => ({ value: option, label: themeLabel(m, option) }))}
      />
      <LocaleSwitcher<Locale>
        locales={locales}
        value={locale}
        onChange={setLocale}
        labels={localeLabels}
      />
    </div>
  )
}
