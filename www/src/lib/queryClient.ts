import { QueryClient } from "@tanstack/react-query"

/** The app's data cache. Its files change only with a deploy, so what's loaded stays fresh (no refetches on focus or
 *  remount); unused entries go after the default 5 minutes. */
export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: Infinity,
            refetchOnWindowFocus: false,
            retry: 1,
        },
    },
})
