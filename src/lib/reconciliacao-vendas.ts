import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import type { PdfClienteLine } from "@/types/reconciliacao"

const cent = (v: number) => Math.round(v * 100) / 100

/**
 * Compare the MAPA 104 (net sales per client in the month) with this seller's sales in the system.
 * One item per client on the map, plus one VENDA_EXTRA per client sold to in the system but missing
 * from the map. Used by the upload and by "Reverificar".
 */
export async function compararVendas(userId: string, mes: number, ano: number, clientesPdf: PdfClienteLine[]) {
  const vendas = await prisma.venda.findMany({
    where: { mes, ano, cliente: { userId } }, // the MAPA 104 is per seller
    include: { cliente: true, devolucoes: { select: { totalDevolvido: true, totalSubstituido: true } } }
  })

  // Per client code: net sales (after returns) + objetivo vário values, which the map includes
  const porCliente = new Map<string, { clienteId: string; nome: string; vendaId: string; vendas: number; varios: number }>()
  let totalSistema = 0
  for (const v of vendas) {
    const liquido = Number(v.total) - v.devolucoes.reduce((s, d) => s + Number(d.totalDevolvido) - Number(d.totalSubstituido), 0)
    const varios = Number(v.objetivoVarioValor || 0)
    totalSistema += liquido + varios
    if (!v.cliente.codigo) continue
    const c = porCliente.get(v.cliente.codigo)
    if (c) { c.vendas += liquido; c.varios += varios }
    else porCliente.set(v.cliente.codigo, { clienteId: v.cliente.id, nome: v.cliente.nome, vendaId: v.id, vendas: liquido, varios })
  }

  const itens: Omit<Prisma.ItemReconciliacaoCreateManyInput, "reconciliacaoId">[] = []
  for (const pdf of clientesPdf) {
    const sistema = porCliente.get(pdf.codigo)
    porCliente.delete(pdf.codigo)
    const cliente = await prisma.cliente.findFirst({ where: { codigo: pdf.codigo, userId }, select: { id: true } })
    const valorSistema = sistema ? cent(sistema.vendas + sistema.varios) : null
    const diferenca = valorSistema !== null ? cent(pdf.valorLiquido - valorSistema) : null
    const corresponde = diferenca !== null && Math.abs(diferenca) <= 0.01 // 1 cent tolerance for rounding
    itens.push({
      codigoClientePdf: pdf.codigo,
      nomeClientePdf: pdf.nome,
      valorBrutoPdf: pdf.valorBruto,
      descontoPdf: pdf.desconto,
      valorLiquidoPdf: pdf.valorLiquido,
      clienteId: cliente?.id ?? null,
      vendaId: sistema?.vendaId ?? null,
      valorSistema,
      valorVendas: sistema ? cent(sistema.vendas) : null,
      valorObjetivosVarios: sistema ? cent(sistema.varios) : null,
      corresponde,
      tipoDiscrepancia: !cliente ? "CLIENTE_NAO_EXISTE" : !sistema ? "VENDA_NAO_EXISTE" : corresponde ? null : "VALOR_DIFERENTE",
      diferencaValor: corresponde ? 0 : diferenca
    })
  }
  // Sold in the system but not on the map
  for (const [codigo, s] of porCliente) {
    const total = cent(s.vendas + s.varios)
    itens.push({
      codigoClientePdf: codigo,
      nomeClientePdf: s.nome,
      valorBrutoPdf: 0,
      descontoPdf: 0,
      valorLiquidoPdf: 0,
      clienteId: s.clienteId,
      vendaId: s.vendaId,
      valorSistema: total,
      valorVendas: cent(s.vendas),
      valorObjetivosVarios: cent(s.varios),
      corresponde: false,
      tipoDiscrepancia: "VENDA_EXTRA",
      diferencaValor: -total
    })
  }
  return { itens, totalSistema: cent(totalSistema) }
}

/** Counters and state from the items (resolved items count as correct). */
export function contarItens(itens: { corresponde?: boolean; resolvido?: boolean }[]) {
  const itensCorretos = itens.filter(i => i.corresponde || i.resolvido).length
  const itensComProblema = itens.length - itensCorretos
  return { totalItens: itens.length, itensCorretos, itensComProblema, estado: itensComProblema > 0 ? "COM_PROBLEMAS" as const : "APROVADA" as const }
}
