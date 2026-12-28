/// <reference types="vite/client" />

// SCSS module declarations
declare module '*.module.scss' {
    const classes: { [key: string]: string }
    export default classes
}

declare module '*.scss' {
    const content: { [key: string]: string }
    export default content
}

declare module '*.css' {
    const content: { [key: string]: string }
    export default content
}

interface ImportMetaEnv {
    /** Dev only, from the untracked `.env.development.local`: Stadia's key for map tiles (`src/map/stadia.ts`) */
    readonly VITE_STADIA_API_KEY?: string
}
