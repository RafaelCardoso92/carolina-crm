import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { getEffectiveUserId } from "@/lib/permissions"
import { compararVendas, contarItens } from "@/lib/reconciliacao-vendas"

// POST - Compare the stored MAPA 104 lines again with the sales in the system now (after fixing sales,
// clients, returns), without uploading the PDF again. Resolved items are kept as they are.
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Não autorizado" }, { status: 401 })
    }
    const { id } = await params
    const userId = getEffectiveUserId(session)

    const rec = await prisma.reconciliacaoMensal.findFirst({ where: { id, userId }, include: { itens: true } })
    if (!rec) {
      return NextResponse.json({ success: false, error: "Reconciliação não encontrada" }, { status: 404 })
    }

    // The map's own lines (VENDA_EXTRA items come from the system, not from the map)
    const clientesPdf = rec.itens.filter(i => i.tipoDiscrepancia !== "VENDA_EXTRA").map(i => ({
      codigo: i.codigoClientePdf,
      nome: i.nomeClientePdf,
      valorBruto: Number(i.valorBrutoPdf),
      desconto: Number(i.descontoPdf),
      valorLiquido: Number(i.valorLiquidoPdf)
    }))
    const { itens, totalSistema } = await compararVendas(userId, rec.mes, rec.ano, clientesPdf)

    const resolvidos = rec.itens.filter(i => i.resolvido)
    const codigosResolvidos = new Set(resolvidos.map(i => i.codigoClientePdf))
    const novos = itens.filter(i => !codigosResolvidos.has(i.codigoClientePdf))
    const antes = rec.itens.filter(i => !i.corresponde && !i.resolvido).length
    const contagem = contarItens([...resolvidos, ...novos])

    await prisma.$transaction([
      prisma.itemReconciliacao.deleteMany({ where: { reconciliacaoId: id, resolvido: false } }),
      prisma.itemReconciliacao.createMany({ data: novos.map(i => ({ ...i, reconciliacaoId: id })) }),
      prisma.reconciliacaoMensal.update({
        where: { id },
        data: { ...contagem, totalSistema, diferenca: Math.round((Number(rec.totalLiquidoPdf) - totalSistema) * 100) / 100 }
      })
    ])

    return NextResponse.json({ success: true, verificados: antes, corrigidos: Math.max(0, antes - contagem.itensComProblema) })
  } catch (error) {
    console.error("Error re-checking reconciliacao:", error)
    return NextResponse.json({ success: false, error: "Erro ao reverificar" }, { status: 500 })
  }
}
