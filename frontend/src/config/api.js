// Central API endpoint resolution:
// 1. Explicit build-time VITE_API_URL for split-domain deployments (e.g. https://api.printgo.in)
// 2. Local development Vite server -> http://localhost:5000
// 3. Same-origin reverse proxy (Caddy/Nginx VPS setup) -> window.location.origin
export const API_URL = (
  import.meta.env.VITE_API_URL
  || (import.meta.env.DEV ? 'http://localhost:5000' : (typeof window !== 'undefined' ? window.location.origin : ''))
).replace(/\/+$/, '');
