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
export async function verificarLinha(
  linha: LinhaMapa,
  userId: string,
  clientes: Map<string, Cliente | null> = new Map()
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
    return { c, parcela, temPrestacao: !!parcela || semParcelas, valorPrestacao: cent(semIva * parte), taxa, pago }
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
  const comSistema = rec.itens.filter(i => i.comissaoSistema !== null)
  const totalSistema = cent(comSistema.reduce((s, i) => s + Number(i.valorLiquidoPdf), 0))
  const totalComissaoSistema = cent(comSistema.reduce((s, i) => s + Number(i.comissaoSistema), 0))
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
