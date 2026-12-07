// O proxy de mesma origem em /api aceita cookies de sessão. A URL explícita
// continua disponível para ambientes que consomem somente a API Bearer.
export const URL_API = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '')
