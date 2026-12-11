import { prisma } from "@/lib/prisma"
import { Prisma, type Cliente, type TipoDiscrepanciaComissao } from "@prisma/client"

const cent = (v: number) => Math.round(v * 100) / 100

/** Plain JSON copy with every Prisma Decimal as a number (Decimals otherwise arrive as strings, so "0" !== 0). */
export function comNumeros<T>(dados: T): T {
  return JSON.parse(JSON.stringify(dados, function (this: Record<string, unknown>, chave, valor) {
    return Prisma.Decimal.isDecimal(this[chave]) ? Number(this[chave]) : valor
  }))
}

export type LinhaMapa = { entidade: string; numero: string; prestacao: number; valorLiquido: number; valorComissao: number }

export type Verificacao = {
  cliente: Cliente | null
  cobrancaId: string | null
  parcelaId: string | null
  valorSistema: number | null
  comissaoSistema: number | null
  corresponde: boolean
  tipoDiscrepancia: TipoDiscrepanciaComissao | null
  diferencaValor: number | null
  diferencaComissao: number | null
  notas: string | null
}

/**
 * Check one line of the commissions map against the system. A line is a payment on one prestação of an
 * invoice that may be from an earlier month: find the invoice by its number (any month) and the parcela by
 * the prestação number, then check the commission paid = amount paid × that invoice's commission rate.
 * `clientes` caches the client lookup per code across lines.
 */
/** "entidade|numero|prestacao" of a map line, to know which prestações the map itself names. */
export const chaveLinha = (entidade: string, numero: string, prestacao: number) => `${entidade}|${numero}|${prestacao}`

/**
 * The map being checked: its month, and every prestação it names. Lets a payment the map files under
 * one prestação match the same payment registered under another prestação in the system.
 */
export type ContextoMapa = { mes: number; ano: number; linhas: Set<string> }

export async function verificarLinha(
  linha: LinhaMapa,
  userId: string,
  clientes: Map<string, Cliente | null> = new Map(),
  contexto?: ContextoMapa
): Promise<Verificacao> {
  if (!clientes.has(linha.entidade)) {
    clientes.set(linha.entidade, await prisma.cliente.findFirst({ where: { codigo: linha.entidade, userId } }))
  }
  const cliente = clientes.get(linha.entidade) ?? null
  const v: Verificacao = {
    cliente, cobrancaId: null, parcelaId: null, valorSistema: null, comissaoSistema: null,
    corresponde: false, tipoDiscrepancia: null, diferencaValor: null, diferencaComissao: null, notas: null
  }
  const valorLiquidoPdf = cent(linha.valorLiquido)
  const valorComissaoPdf = cent(linha.valorComissao)

  if (!cliente) {
    v.tipoDiscrepancia = "CLIENTE_NAO_EXISTE"
    return v
  }

  const cobrancas = await prisma.cobranca.findMany({
    where: { clienteId: cliente.id, fatura: linha.numero },
    include: { parcelas: true }
  })
  // The same invoice number can exist more than once for a client: take the one with this prestação
  // whose value is closest to the PDF
  const m = cobrancas.map(c => {
    const valor = Number(c.valor) || 0
    const semIva = Number(c.valorSemIva || c.valor) || 0
    const parcela = c.parcelas.find(p => p.numero === linha.prestacao) ?? null
    const semParcelas = c.parcelas.length === 0 && linha.prestacao <= Math.max(1, c.numeroParcelas)
    const parte = parcela ? (valor > 0 ? Number(parcela.valor) / valor : 0) : semParcelas ? 1 / Math.max(1, c.numeroParcelas) : 0
    const taxa = semIva > 0 ? Number(c.comissao || 0) / semIva : 0
    const pago = parcela ? parcela.pago || Number(parcela.valorPago || 0) > 0 : c.pago || Number(c.valorPago || 0) > 0
    return { c, parcela, temPrestacao: !!parcela || semParcelas, valorPrestacao: cent(semIva * parte), taxa, pago, valor, semIva }
  }).sort((a, b) =>
    Number(b.temPrestacao) - Number(a.temPrestacao) ||
    Math.abs(a.valorPrestacao - valorLiquidoPdf) - Math.abs(b.valorPrestacao - valorLiquidoPdf)
  )[0]

  if (!m) {
    v.tipoDiscrepancia = "COBRANCA_NAO_EXISTE"
    return v
  }
  v.cobrancaId = m.c.id
  if (!m.temPrestacao) {
    v.tipoDiscrepancia = "PARCELA_NAO_EXISTE"
    v.notas = `A fatura tem ${m.c.parcelas.length || m.c.numeroParcelas} prestação(ões) no sistema; o mapa refere a ${linha.prestacao}.ª`
    return v
  }

  // A prestação can be paid in several goes (or a cent residue): the commission due is
  // what was paid × the invoice's commission rate. The prestação value is only informative.
  v.parcelaId = m.parcela?.id ?? null
  v.valorSistema = m.valorPrestacao
  v.comissaoSistema = cent(valorLiquidoPdf * m.taxa)
  v.diferencaValor = cent(valorLiquidoPdf - v.valorSistema)
  v.diferencaComissao = cent(valorComissaoPdf - v.comissaoSistema)
  if (Math.abs(v.diferencaValor) > 0.05) {
    v.notas = `Valor diferente da prestação: a ${linha.prestacao}.ª tem ${v.valorSistema.toFixed(2).replace(".", ",")} € sem IVA no sistema (pagamento parcial ou acerto)`
  }

  // Commission is what matters; tolerance for cent rounding
  if (Math.abs(v.diferencaComissao) > 0.05) {
    v.tipoDiscrepancia = "COMISSAO_DIFERENTE"
  } else if (!m.pago && (() => {
    // Carolina 2026-12-11: the map can number a prestação differently from the system (map says the 2.ª,
    // only the 1.ª was paid and it is already marked paid here). Same payment = another prestação of this
    // invoice, paid in the map's month, same value, and not named by any other line of the map.
    if (!contexto) return false
    const outra = m.c.parcelas.find(p =>
      p.numero !== linha.prestacao && p.pago && p.dataPago &&
      p.dataPago.getUTCFullYear() === contexto.ano && p.dataPago.getUTCMonth() + 1 === contexto.mes &&
      !contexto.linhas.has(chaveLinha(linha.entidade, linha.numero, p.numero)) &&
      m.valor > 0 && Math.abs(cent(m.semIva * Number(p.valor) / m.valor) - valorLiquidoPdf) <= 0.05
    )
    if (!outra) return false
    v.parcelaId = outra.id
    v.valorSistema = cent(m.semIva * Number(outra.valor) / m.valor)
    v.diferencaValor = cent(valorLiquidoPdf - v.valorSistema)
    v.notas = `No mapa é a ${linha.prestacao}.ª prestação; no sistema este pagamento está na ${outra.numero}.ª (já paga)`
    return true
  })()) {
    v.corresponde = true
    v.diferencaComissao = 0
  } else if (!m.pago) {
    v.diferencaComissao = 0
    v.tipoDiscrepancia = "PAGAMENTO_EXTRA_PDF"
    v.notas = "Paga no mapa, mas ainda por marcar como paga no sistema"
  } else {
    v.corresponde = true
    v.diferencaComissao = 0
  }
  return v
}

/** Recompute a reconciliation's counters, totals and state from its items. */
export async function atualizarTotais(reconciliacaoId: string) {
  const rec = await prisma.reconciliacaoComissoes.findUnique({ where: { id: reconciliacaoId }, include: { itens: true } })
  if (!rec) return
  // A resolved line with nothing to compare in the system (e.g. no invoice number) counts with the map's
  // own commission, so the total adds up to the document (Carolina 2026-12-11).
  const contam = rec.itens.filter(i => i.comissaoSistema !== null || i.resolvido)
  const totalSistema = cent(contam.reduce((s, i) => s + Number(i.valorLiquidoPdf), 0))
  const totalComissaoSistema = cent(contam.reduce((s, i) => s + Number(i.comissaoSistema ?? i.valorComissaoPdf), 0))
  const itensCorretos = rec.itens.filter(i => i.corresponde || i.resolvido).length
  const itensComProblema = rec.itens.length - itensCorretos
  await prisma.reconciliacaoComissoes.update({
    where: { id: reconciliacaoId },
    data: {
      totalSistema,
      totalComissaoSistema,
      diferenca: cent(Number(rec.totalLiquidoPdf) - totalSistema),
      diferencaComissao: cent(Number(rec.totalComissaoPdf) - totalComissaoSistema),
      itensCorretos,
      itensComProblema,
      estado: itensComProblema === 0 ? "APROVADA" : rec.itens.some(i => i.resolvido) ? "EM_REVISAO" : "COM_PROBLEMAS"
    }
  })
}
