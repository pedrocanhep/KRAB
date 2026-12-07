import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { config } from './config.ts'

export function clienteDoUsuario(token: string): SupabaseClient {
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

// alteração Pedro: as rotas de Auth criavam clientes anônimos separados com as mesmas opções.
// Cada chamada continua isolada, inclusive durante renovação e recuperação.
export function clienteAnonimo() {
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}
