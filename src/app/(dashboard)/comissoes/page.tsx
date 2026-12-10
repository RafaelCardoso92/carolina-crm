export const dynamic = "force-dynamic"

import Link from "next/link"
import type { Session } from "next-auth"
import { prisma } from "@/lib/prisma"
import { auth } from "@/lib/auth"
import { userScopedWhere, getEffectiveUserId } from "@/lib/api-auth"
import { getComissaoVendedorForDate } from "@/lib/comissao"
import ComissoesView from "./ComissoesView"
import ResumoAnual from "./ResumoAnual"

const meses = [
  "", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
]

const TABS = [
  { id: "resumo", label: "Comissões e prémios" },
  { id: "reconciliacao", label: "Reconciliação" }
] as const

export default async function ComissoesPage({ searchParams }: { searchParams: Promise<{ ano?: string; tab?: string }> }) {
  const session = await auth()
  if (!session?.user) return null
  const params = await searchParams
  const tab = params.tab === "reconciliacao" ? "reconciliacao" : "resumo"

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl md:text-3xl font-bold text-foreground">Comissões</h1>
      </div>

      <nav className="mb-6 flex gap-1 border-b border-border" aria-label="Secções de comissões">
        {TABS.map(t => (
          <Link
            key={t.id}
            href={t.id === "resumo" ? "/comissoes" : `/comissoes?tab=${t.id}`}
            aria-current={tab === t.id ? "page" : undefined}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
              tab === t.id
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "resumo" ? await Resumo(session, params.ano) : await Reconciliacao(session)}
    </div>
  )
}

async function Resumo(session: Session, anoParam?: string) {
  const anoAtual = new Date().getFullYear()
  const anosResumo = [...new Set([anoAtual, ...(await prisma.venda.findMany({
    where: { cliente: userScopedWhere(session) }, select: { ano: true }, distinct: ["ano"]
  })).map(v => v.ano)])].sort((a, b) => b - a)
  const anoPedido = Number(anoParam)
  const anoResumo = anosResumo.includes(anoPedido) ? anoPedido : anoAtual

  // Current effective commission rate + per-seller history (so the seller can
  // verify the rate actually applied to their cobranças)
  const effectiveUserId = getEffectiveUserId(session)
  const taxaAtual = await getComissaoVendedorForDate(effectiveUserId, new Date())
  const historicoTaxas = await prisma.historicoComissaoVendedor.findMany({
    where: { userId: effectiveUserId },
    orderBy: { dataInicio: "desc" },
    take: 5
  })

  return (
    <>
      <div className="mb-6 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-sm text-muted-foreground">A tua taxa de comissão atual:</span>
          <span className="text-2xl font-bold text-foreground">{taxaAtual}%</span>
          {historicoTaxas[0]?.dataFim === null && historicoTaxas[0] && (
            <span className="text-sm text-muted-foreground">
              desde {new Date(historicoTaxas[0].dataInicio).toLocaleDateString("pt-PT")}
            </span>
          )}
        </div>
        {historicoTaxas.length > 1 && (
          <div className="mt-2 text-xs text-muted-foreground">
            Histórico: {historicoTaxas.map(h =>
              `${Number(h.percentagem)}% (${new Date(h.dataInicio).toLocaleDateString("pt-PT")}${h.dataFim ? ` – ${new Date(h.dataFim).toLocaleDateString("pt-PT")}` : " – atual"})`
            ).join(" · ")}
          </div>
        )}
      </div>

      <ResumoAnual ano={anoResumo} userFilter={userScopedWhere(session)} anos={anosResumo} />
    </>
  )
}

async function Reconciliacao(session: Session) {
  const reconciliacoes = await prisma.reconciliacaoComissoes.findMany({
    where: { ...userScopedWhere(session) },
    include: {
      itens: {
        include: {
          cliente: {
            select: { id: true, nome: true, codigo: true }
          },
          cobranca: {
            select: { id: true, fatura: true, valor: true, comissao: true }
          },
          parcela: {
            select: { id: true, numero: true, valor: true, dataPago: true }
          }
        }
      }
    },
    orderBy: [{ ano: "desc" }, { mes: "desc" }]
  })

  // Get available years from existing data
  const years = new Set<number>()
  reconciliacoes.forEach(r => years.add(r.ano))
  years.add(new Date().getFullYear())

  // Ensure types are properly converted
  const reconciliacoesTyped = reconciliacoes.map(r => ({
    ...r,
    totalLiquidoPdf: Number(r.totalLiquidoPdf),
    totalComissaoPdf: Number(r.totalComissaoPdf),
    totalSistema: Number(r.totalSistema),
    totalComissaoSistema: Number(r.totalComissaoSistema),
    diferenca: Number(r.diferenca),
    diferencaComissao: Number(r.diferencaComissao),
    itens: r.itens.map(i => ({
      ...i,
      valorLiquidoPdf: Number(i.valorLiquidoPdf),
      valorComissaoPdf: Number(i.valorComissaoPdf),
      valorSistema: i.valorSistema ? Number(i.valorSistema) : null,
      comissaoSistema: i.comissaoSistema ? Number(i.comissaoSistema) : null,
      diferencaValor: i.diferencaValor ? Number(i.diferencaValor) : null,
      diferencaComissao: i.diferencaComissao ? Number(i.diferencaComissao) : null,
      cobranca: i.cobranca ? {
        ...i.cobranca,
        valor: Number(i.cobranca.valor),
        comissao: i.cobranca.comissao ? Number(i.cobranca.comissao) : null
      } : null,
      parcela: i.parcela ? {
        ...i.parcela,
        valor: Number(i.parcela.valor)
      } : null
    }))
  }))

  return (
    <>
      <p className="mb-6 text-muted-foreground">Compare os pagamentos do mapa de comissões com o sistema</p>
      <ComissoesView
        reconciliacoes={reconciliacoesTyped}
        meses={meses}
        anosDisponiveis={Array.from(years).sort((a, b) => b - a)}
      />
    </>
  )
}
