/** Phone widths: the same breakpoint as the stylesheets' `@media (max-width: 600px)`. */
export const PHONE_QUERY = '(max-width: 600px)'

/** Whether the window is phone-width now (for defaults; it doesn't follow resizes). */
export const isPhoneWidth = (): boolean =>
    typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches
