import { identity } from '../identity/identity'

/** The Product mark: the identity logo, or the first letter of its name. */
export function BrandMark() {
  if (identity.logo)
    return <img src={identity.logo} alt="" className="size-8 rounded-md object-contain" />
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary font-semibold text-primary-foreground"
    >
      {identity.name.trim().charAt(0).toUpperCase()}
    </span>
  )
}
