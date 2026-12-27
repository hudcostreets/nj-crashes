import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { installSelectBlur } from './selectFocus'

const tick = () => new Promise(r => setTimeout(r))

let select: HTMLSelectElement

const fire = (type: string, init: EventInit & { key?: string } = {}) => {
    const e = init.key !== undefined
        ? new KeyboardEvent(type, { bubbles: true, key: init.key })
        : new Event(type, { bubbles: true })
    select.dispatchEvent(e)
}

/** What Chrome sends for a mouse press + release on the select */
const press = () => { fire('pointerdown'); select.focus(); fire('click') }

beforeAll(() => installSelectBlur(document))

beforeEach(() => {
    document.body.innerHTML = '<select><option>1y</option><option>3y</option></select><button>other</button>'
    select = document.querySelector('select')!
    ;(document.activeElement as HTMLElement | null)?.blur()
})

describe('installSelectBlur', () => {
    it('keeps focus while the list is open, and gives it up once an option is picked', async () => {
        press()
        await tick()
        const whileOpen = document.activeElement === select
        // Picking an option: `change` (a new value) and the second click
        select.value = '3y'
        fire('change')
        fire('click')
        await tick()
        expect([whileOpen, document.activeElement === select]).toEqual([true, false])
    })

    it('gives up focus when the same option is picked again (a second click, no `change`)', async () => {
        press()
        fire('click')
        await tick()
        expect(document.activeElement === select).toBe(false)
    })

    it('gives up focus when Escape closes the list', async () => {
        press()
        fire('keydown', { key: 'Escape' })
        await tick()
        expect(document.activeElement === select).toBe(false)
    })

    it('keeps focus for keyboard use: arrow keys after the list closes, or a select reached by Tab', async () => {
        press()
        fire('keydown', { key: 'ArrowDown' })
        select.value = '3y'
        fire('change')
        await tick()
        const afterArrow = document.activeElement === select
        select.blur()
        select.focus()  // Tab: no pointerdown
        select.value = '1y'
        fire('change')
        await tick()
        expect([afterArrow, document.activeElement === select]).toEqual([true, true])
    })

    it('starts over after the select loses focus', async () => {
        press()
        select.blur()
        press()  // opens again: a first click, not a closing one
        await tick()
        expect(document.activeElement === select).toBe(true)
    })
})
