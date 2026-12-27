/**
 * A `<select>` opened with the mouse or a finger gives up focus when its list closes, so it doesn't keep a focus ring
 * or take keys meant for the page (Vimium's, or the app's hotkeys). A select reached by keyboard keeps focus, so arrow
 * keys can keep changing it.
 *
 * Nothing fires when a select's list closes, so this goes by what does: Chrome and Firefox send the select a `click`
 * both when the list opens and when an option is picked (same option or not), so the second click closes it; a
 * different option also fires `change`; Escape closes it without either.
 */
let pointerSelect: HTMLSelectElement | null = null
let open = false

function release(select: HTMLSelectElement) {
    pointerSelect = null
    open = false
    // After the event: blurring mid-event can reopen or cancel the list
    setTimeout(() => { if (document.activeElement === select) select.blur() })
}

export function installSelectBlur(doc: Document = document) {
    doc.addEventListener('pointerdown', e => {
        const t = e.target instanceof HTMLSelectElement ? e.target : null
        if (t !== pointerSelect) open = false
        pointerSelect = t
    }, true)
    doc.addEventListener('click', e => {
        const t = e.target
        if (!(t instanceof HTMLSelectElement) || t !== pointerSelect) return
        if (open) release(t)
        else open = true
    }, true)
    doc.addEventListener('keydown', e => {
        const t = e.target
        if (!(t instanceof HTMLSelectElement) || t !== pointerSelect) return
        if (e.key === 'Escape') release(t)
        else { pointerSelect = null; open = false }  // keyboard use from here on: keep focus
    }, true)
    doc.addEventListener('change', e => {
        const t = e.target
        if (t instanceof HTMLSelectElement && t === pointerSelect) release(t)
    }, true)
    doc.addEventListener('focusout', e => {
        if (e.target === pointerSelect) { pointerSelect = null; open = false }
    }, true)
}
