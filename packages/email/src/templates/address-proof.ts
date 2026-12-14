import { escapeHtml } from '../escape-html'
import { assertSafeTokenHref, type TokenHrefPolicy } from '../safe-token-href'
import { type EmailTemplateOptions, getTemplateCopy, templateValue } from './copy'

/** Login address proof (ADR-0031 D4): the link opens an App page that confirms with a POST. */
export function buildAddressProofEmailText(
  props: { to: string; proofUrl: string; expiresHint?: string } & TokenHrefPolicy &
    EmailTemplateOptions,
) {
  const c = getTemplateCopy(props.locale)
  const product = templateValue(props.productName)
  const href = assertSafeTokenHref(props.proofUrl, props)
  const intro = c.proofIntro(product)
  const expiry = c.expiresIn(templateValue(props.expiresHint ?? c.oneHour))
  return {
    to: props.to,
    subject: c.proofSubject(product),
    text: [intro, c.proofLink(href), expiry, c.ignoreRequest].join('\n'),
    html: `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(href)}">${escapeHtml(c.proofAction)}</a></p><p>${escapeHtml(expiry)}</p><p>${escapeHtml(c.ignoreRequest)}</p>`,
  }
}
