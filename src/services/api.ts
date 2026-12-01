// Configure VITE_API_URL com o endereço público da API ao gerar o build.
export const URL_API = (import.meta.env?.VITE_API_URL || 'http://localhost:3333').replace(
  /\/+$/,
  '',
)
