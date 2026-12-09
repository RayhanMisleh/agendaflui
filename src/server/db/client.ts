import { PrismaPg } from '@prisma/adapter-pg'
import { env, runtimeDatabaseUrl } from '@/server/env'
import { pgConfig } from './connection'
import { PrismaClient } from './generated/client'

const globalParaPrisma = globalThis as unknown as { prisma?: PrismaClient }

function criarCliente(): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg(pgConfig(runtimeDatabaseUrl(env))) })
}

/**
 * Um cliente (e um pool de conexões) por processo, em qualquer ambiente. O build de produção do Next carrega este módulo em
 * mais de uma cópia (páginas, rotas e o agendador); sem guardar o cliente no `globalThis`, cada cópia abriria o seu pool, e a
 * soma passaria do limite de conexões do banco: as consultas ficam esperando conexão e as transações falham (P2028).
 */
export const prisma: PrismaClient = (globalParaPrisma.prisma ??= criarCliente())
