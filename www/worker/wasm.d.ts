/** A `.wasm` import: wrangler compiles it at build time (a Worker may not compile wasm from bytes at runtime). */
declare module '*.wasm' {
    const module: WebAssembly.Module
    export default module
}
