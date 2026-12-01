function exigir(nome: string): string {
  const valor = process.env[nome]
  if (!valor) throw new Error(`Variável de ambiente ausente: ${nome} (veja .env.example)`)
  return valor
}

// alteração Pedro: a configuração aceitava HTTP em qualquer ambiente; produção exige URLs HTTPS para frontend e Supabase.
function url(nome: string, valor: string): URL {
  const endereco = URL.parse(valor)
  if (
    !endereco ||
    !['http:', 'https:'].includes(endereco.protocol) ||
    endereco.username ||
    endereco.password ||
    (process.env.NODE_ENV === 'production' && endereco.protocol !== 'https:')
  ) {
    throw new Error(`URL inválida em ${nome}.`)
  }
  return endereco
}

const cors = url('CORS_ORIGIN', process.env.CORS_ORIGIN ?? 'http://localhost:5173')
if (cors.href !== `${cors.origin}/`)
  throw new Error('CORS_ORIGIN deve conter apenas a origem do frontend.')

export const config = {
  port: Number(process.env.PORT ?? 3333),
  supabaseUrl: url('SUPABASE_URL', exigir('SUPABASE_URL')).href.replace(/\/$/, ''),
  supabaseAnonKey: exigir('SUPABASE_ANON_KEY'),
  corsOrigin: cors.origin,
}
