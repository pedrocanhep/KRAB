// alteração Pedro: fixtures de autenticação usavam Bearer opaco; o Auth simulado recebe JWT com identidade e nível explícitos.
export function jwtTeste(sub: string, aal = 'aal2', segundos = 3600) {
  const codificar = (valor: object) => Buffer.from(JSON.stringify(valor)).toString('base64url')
  return `${codificar({ alg: 'HS256', typ: 'JWT' })}.${codificar({
    sub,
    aal,
    exp: Math.floor(Date.now() / 1000) + segundos,
  })}.assinatura-simulada`
}
