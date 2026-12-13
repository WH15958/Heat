export function supportsPreview(path: string) {
  return path === '/' || path === '/control'
}

// Choose the data source once, before any page sets up its subscriptions.
export const isOfflineDemo = import.meta.env?.DEV === true && typeof window !== 'undefined'
  && supportsPreview(window.location.pathname)
  && new URLSearchParams(window.location.search).get('demo') === '1'

export function previewLink(path: string) {
  return isOfflineDemo && supportsPreview(path) ? `${path}?demo=1` : path
}
