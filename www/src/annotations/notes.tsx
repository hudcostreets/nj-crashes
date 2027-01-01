import { useCallback } from "react"
import type { PlotNote } from "pltly/core"
import { NOTE_GLYPHS } from "pltly/core"
import { NoteBody, PlotNotes, useNotes, type NotesState } from "pltly/react"
import { useResetSolo } from "@/src/lib/ResetSoloContext"
import { Tooltip } from "@/src/tooltip"
import type { Annotation } from "./types"
import css from "./Annotation.module.scss"

/** An annotation as a pltly plot note: its `year_range` as the band's `x0` / `x1`. Its title needn't give the years:
 *  the plot's list shows them after it. */
export type Note = PlotNote<Pick<Annotation, 'applies_to' | 'authored'>> & Pick<Annotation, 'title' | 'body' | 'severity' | 'refs'>

/** The annotations that cover years, as plot notes (an annotation with no `year_range` has nothing to draw). */
export function toNotes(annotations: Annotation[]): Note[] {
    return annotations.flatMap(a => {
        const yr = a.applies_to.year_range
        return yr ? [{ ...a, x0: yr[0], x1: yr[1] }] : []
    })
}

/** Which notes are open (`useNotes`); the page's reset (double-click, Esc) closes pinned ones. */
export function usePageNotes(notes: Note[]): NotesState<Note> {
    const state = useNotes(notes)
    const { pinAll } = state
    useResetSolo(useCallback(() => pinAll(false), [pinAll]))
    return state
}

/** The first note's glyph and a chevron, beside the plot's controls (or under a table): a click opens (pins) the
 *  notes, or closes them. The chevron points down while any is open. */
export function NotesTrigger({ state }: { state: NotesState<Note> }) {
    const { notes, isOpen, isPinned, pinAll } = state
    if (!notes.length) return null
    const first = notes[0]
    const open = notes.some(n => isOpen(n.id))
    const pinned = notes.every(n => isPinned(n.id))
    return (
        <Tooltip title={`${first.title}: ${pinned ? 'click to close' : 'click to keep open'}`}>
            <button
                type="button"
                className={`${css.trigger} ${css[first.severity]} ${open ? css.open : ''} ${pinned ? css.pinned : ''}`}
                aria-label={first.title}
                aria-expanded={open}
                onClick={() => pinAll(!pinned)}
            >
                <span className={css.triggerIcon}>{NOTE_GLYPHS[first.severity]}</span>
                <span className={css.triggerChevron} aria-hidden>{open ? '▾' : '▸'}</span>
            </button>
        </Tooltip>
    )
}

/** The open notes' text, below the plot or table. */
export function NotesBody({ state }: { state: NotesState<Note> }) {
    return (
        <PlotNotes
            state={state}
            summary={false}
            className={css.notes}
            style={{ fontSize: '0.94rem' }}
            renderBody={n => <>
                <NoteBody note={n} />
                <div className={css.noteMeta}>Note by {n.authored.author}{n.authored.date && <> · {n.authored.date}</>}</div>
            </>}
        />
    )
}
