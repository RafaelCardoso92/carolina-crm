import { NextRequest, NextResponse } from "next/server"
import type { Cliente } from "@prisma/client"
import { auth } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { getEffectiveUserId } from "@/lib/permissions"
import { verificarLinha, atualizarTotais, chaveLinha } from "@/lib/reconciliacao-comissoes"

// POST - Check the open items again against the current system data (after fixing payments, clients,
// invoices), without uploading the PDF again. Resolved and hand-edited items are left as they are.
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Não autorizado" }, { status: 401 })
    }
    const { id } = await params
    const userId = getEffectiveUserId(session)

    const rec = await prisma.reconciliacaoComissoes.findFirst({
      where: { id, userId },
      include: { itens: { where: { corresponde: false, resolvido: false, editadoManualmente: false } } }
    })
    if (!rec) {
      return NextResponse.json({ success: false, error: "Reconciliação não encontrada" }, { status: 404 })
    }

    const clientes = new Map<string, Cliente | null>()
    const todas = await prisma.itemReconciliacaoComissao.findMany({
      where: { reconciliacaoId: id }, select: { codigoClientePdf: true, numeroPdf: true, parcelaPdf: true }
    })
    const contexto = { mes: rec.mes, ano: rec.ano, linhas: new Set(todas.map(t => chaveLinha(t.codigoClientePdf, t.numeroPdf, t.parcelaPdf))) }
    let corrigidos = 0
    for (const item of rec.itens) {
      const v = await verificarLinha({
        entidade: item.codigoClientePdf,
        numero: item.numeroPdf,
        prestacao: item.parcelaPdf,
        valorLiquido: Number(item.valorLiquidoPdf),
        valorComissao: Number(item.valorComissaoPdf)
      }, userId, clientes, contexto)
      if (v.corresponde) corrigidos++
      await prisma.itemReconciliacaoComissao.update({
        where: { id: item.id },
        data: {
          nomeClientePdf: v.cliente?.nome ?? item.nomeClientePdf,
          clienteId: v.cliente?.id ?? null,
          cobrancaId: v.cobrancaId,
          parcelaId: v.parcelaId,
          valorSistema: v.valorSistema,
          comissaoSistema: v.comissaoSistema,
          corresponde: v.corresponde,
          tipoDiscrepancia: v.tipoDiscrepancia,
          diferencaValor: v.diferencaValor,
          diferencaComissao: v.diferencaComissao,
          notas: v.notas
        }
      })
    }
    await atualizarTotais(id)

    return NextResponse.json({ success: true, verificados: rec.itens.length, corrigidos })
  } catch (error) {
    console.error("Error re-checking reconciliacao comissoes:", error)
    return NextResponse.json({ success: false, error: "Erro ao reverificar" }, { status: 500 })
  }
}
