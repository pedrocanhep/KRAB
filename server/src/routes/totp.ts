import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AuthError } from '@supabase/supabase-js'
import { z } from 'zod'
import { lerClaims, validarSessao } from '../auth.ts'
import { gravarCookieSessao, origemDaSessao } from '../services/sessao.ts'
import { criarLimitador } from '../limitador.ts'

const verificarSchema = z
  .object({ fator_id: z.uuid(), codigo: z.string().regex(/^\d{6}$/) })
  .strict()
const permitirPreparo = criarLimitador(5, 5 * 60_000)
const permitirCodigo = criarLimitador(10, 5 * 60_000)

function limitar(reply: FastifyReply) {
  return reply.code(429).send({ mensagem: 'Aguarde alguns minutos e tente novamente.' })
}

function responderErroTotp(reply: FastifyReply, error: AuthError) {
  if (error.status === 401) {
    return reply.code(401).send({ mensagem: 'Sessão expirada. Entre novamente.' })
  }
  if (error.status === 429) return limitar(reply)
  if (error.code === 'mfa_verification_failed' || error.code === 'mfa_challenge_expired') {
    return reply
      .code(422)
      .send({ mensagem: 'Código inválido ou expirado. Digite um novo código do autenticador.' })
  }
  if (error.code === 'too_many_enrolled_mfa_factors') {
    return reply.code(409).send({
      mensagem:
        'Há configurações de autenticador pendentes. Aguarde alguns minutos e tente novamente.',
    })
  }
  return reply
    .code(503)
    .send({ mensagem: 'A verificação em duas etapas está indisponível. Tente novamente.' })
}

export async function totpRoutes(app: FastifyInstance) {
  // alteração Pedro: o login terminava após validar a senha; a sessão inicial só prepara ou verifica o TOTP nativo.
  app.post('/auth/totp/preparar', async (req, reply) => {
    const sessao = await validarSessao(req, reply)
    if (!sessao) return
    const fatores = sessao.user.factors ?? []
    const verificados = fatores.filter((fator) => fator.status === 'verified')
    const totp = verificados.filter((fator) => fator.factor_type === 'totp')
    if (totp.length) {
      return { fatores: totp.map((fator) => ({ id: fator.id, nome: fator.friendly_name })) }
    }
    if (verificados.length || sessao.nivel === 'aal2') {
      return reply
        .code(409)
        .send({ mensagem: 'Esta conta precisa de um autenticador TOTP configurado no Supabase.' })
    }
    if (!permitirPreparo(sessao.user.id)) return limitar(reply)
    // Nomes distintos permitem uma nova tentativa após abandonar um QR. O Auth gerencia a expiração dos fatores pendentes.
    const { data, error } = await sessao.db.auth.mfa.enroll({
      factorType: 'totp',
      issuer: 'KRAB',
      friendlyName: `KRAB ${randomUUID().slice(0, 8)}`,
    })
    if (error) return responderErroTotp(reply, error)
    // alteração Pedro: antes retornava apenas o QR Code; agora permite configurar o autenticador manualmente.
    return {
      fatores: [{ id: data.id }],
      qr_code: data.totp.qr_code,
      secret: data.totp.secret,
    }
  })

  app.post('/auth/totp/verificar', async (req, reply) => {
    const sessao = await validarSessao(req, reply)
    if (!sessao) return
    const { fator_id, codigo } = verificarSchema.parse(req.body)
    const fator = sessao.user.factors?.find(
      (item) => item.id === fator_id && item.factor_type === 'totp',
    )
    if (!fator)
      return reply.code(404).send({ mensagem: 'Autenticador indisponível. Entre novamente.' })
    if (!permitirCodigo(sessao.user.id)) return limitar(reply)

    const { data, error } = await sessao.db.auth.mfa.challengeAndVerify({
      factorId: fator.id,
      code: codigo,
    })
    if (error) return responderErroTotp(reply, error)
    const claims = lerClaims(data.access_token)
    if (
      claims.aal !== 'aal2' ||
      claims.sub !== sessao.user.id ||
      typeof claims.exp !== 'number' ||
      !Number.isFinite(claims.exp) ||
      claims.exp <= Date.now() / 1000
    ) {
      return reply
        .code(503)
        .send({ mensagem: 'Não foi possível confirmar a sessão. Entre novamente.' })
    }
    // alteração Pedro: o TOTP só devolvia o Bearer. Na origem do KRAB, uma
    // verificação bem-sucedida também habilita renovação via cookie HttpOnly.
    if (origemDaSessao(req) && data.refresh_token) gravarCookieSessao(reply, data.refresh_token)
    return { access_token: data.access_token, expires_at: claims.exp }
  })
}
