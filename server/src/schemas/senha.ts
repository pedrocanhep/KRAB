import { z } from 'zod'
import { SENHA_MAXIMA_BYTES, SENHA_MINIMA } from './cadastro.ts'

// Mesma regra de senha do cadastro (mínimo 8; máximo 72 bytes por causa do bcrypt).
const novaSenha = z
  .string()
  .min(SENHA_MINIMA, `A senha deve ter no mínimo ${SENHA_MINIMA} caracteres.`)
  .refine(
    (s) => Buffer.byteLength(s, 'utf8') <= SENHA_MAXIMA_BYTES,
    `A senha deve ter no máximo ${SENHA_MAXIMA_BYTES} caracteres.`,
  )

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'E-mail muito longo.')
  .email('E-mail inválido.')

const confere = {
  message: 'As senhas não conferem.',
  path: ['confirmar_senha'],
}

export const esqueciSenhaSchema = z.object({ email }).strict()

// A senha nova segue o nome "password" (igual ao cadastro).
export const redefinirSenhaSchema = z
  .object({ password: novaSenha, confirmar_senha: z.string() })
  .strict()
  .refine((o) => o.password === o.confirmar_senha, confere)

export const alterarSenhaSchema = z
  .object({
    senha_atual: z.string().min(1, 'Informe a senha atual.'),
    password: novaSenha,
    confirmar_senha: z.string(),
  })
  .strict()
  .refine((o) => o.password === o.confirmar_senha, confere)
  .refine((o) => o.password !== o.senha_atual, {
    message: 'A nova senha deve ser diferente da atual.',
    path: ['password'],
  })