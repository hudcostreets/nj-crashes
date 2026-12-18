// Client-side data loading utilities for Vite
// Replaces the server-side getStaticProps pattern from Next.js

import { getBasePath } from "./basePath"
import { CC2MC2MN } from "@/src/county"

const cache: Record<string, any> = {}

async function fetchJson<T>(path: string): Promise<T> {
    if (cache[path]) return cache[path]
    const basePath = getBasePath()
    const response = await fetch(`${basePath}${path}`)
    if (!response.ok) {
        throw new Error(`Failed to fetch ${path}: ${response.status}`)
    }
    const data = await response.json()
    cache[path] = data
    return data
}

export async function loadCC2MC2MN(): Promise<CC2MC2MN> {
    return fetchJson<CC2MC2MN>('/njdot/cc2mc2mn.json')
}

export async function loadRundate(): Promise<{ rundate: string, refresh_sha?: string }> {
    return fetchJson<{ rundate: string, refresh_sha?: string }>('/njsp/rundate.json')
}
