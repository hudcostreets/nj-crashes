import { afterEach, describe, expect, it } from "vitest"
import { _resetManifestCache, loadManifest } from "./manifest"

/** An R2 bucket whose `get`s answer from `results` in order: a manifest's JSON, `null` (missing), or an error. */
function bucket(results: (object | null | Error)[]): { bucket: R2Bucket, gets: () => number } {
    let n = 0
    const get = async () => {
        const r = results[n++]
        if (r instanceof Error) throw r
        return r === null ? null : { text: async () => JSON.stringify(r) }
    }
    return { bucket: { get } as unknown as R2Bucket, gets: () => n }
}

const manifest = { data_version: "v1", year_range: [2001, 2025] }

describe("loadManifest", () => {
    afterEach(_resetManifestCache)

    it("reads R2 once, then answers from memory", async () => {
        const b = bucket([manifest])
        expect([await loadManifest(b.bucket, "cells"), await loadManifest(b.bucket, "cells"), b.gets()]).toEqual([manifest, manifest, 1])
    })

    it("retries R2 after a failed read, rather than failing every later request", async () => {
        const b = bucket([new Error("R2 internal error"), manifest])
        await expect(loadManifest(b.bucket, "cells")).rejects.toThrow("R2 internal error")
        expect([await loadManifest(b.bucket, "cells"), b.gets()]).toEqual([manifest, 2])
    })

    it("retries R2 after finding no manifest", async () => {
        const b = bucket([null, manifest])
        await expect(loadManifest(b.bucket, "cells")).rejects.toThrow("manifest missing at R2 key: cells/manifest.json")
        expect([await loadManifest(b.bucket, "cells"), b.gets()]).toEqual([manifest, 2])
    })
})
