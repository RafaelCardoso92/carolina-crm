import { Fragment } from "react"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { comissaoGanha, pagoNoMes } from "@/lib/cobranca-valores"
import { formatCurrency } from "@/lib/utils"

const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"]
const cent = (v: number) => Math.round(v * 100) / 100

type Escalao = { minimo: unknown; premio: unknown }
// Highest tier reached (same rule as the dashboard)
function premio(escaloes: Escalao[], total: number): number {
  return escaloes.reduce((p, e) => (total >= Number(e.minimo) ? Math.max(p, Number(e.premio)) : p), 0)
}

// Per month of one year: sales (net of returns), commission earned (by payment month, C.I. apart) and prizes.
// Prizes are per seller, so they are only shown when the view is one seller (userId set).
export default async function ResumoAnual({ ano, userFilter, anos }: { ano: number; userFilter: { userId?: string }; anos: number[] }) {
  const inicio = new Date(ano, 0, 1)
  const fim = new Date(ano + 1, 0, 1)
  const [vendas, devolucoes, parcelas, cobrancas, pMensal, pTrimestral, pAnual] = await Promise.all([
    prisma.venda.groupBy({ by: ["mes"], where: { ano, cliente: userFilter }, _sum: { total: true } }),
    prisma.devolucao.findMany({
      where: { venda: { ano, cliente: userFilter } },
      select: { totalDevolvido: true, totalSubstituido: true, venda: { select: { mes: true } } }
    }),
    prisma.parcela.findMany({
      where: { pago: true, dataPago: { gte: inicio, lt: fim }, cobranca: { cliente: userFilter } },
      select: { valor: true, dataPago: true, cobranca: { select: { valor: true, comissao: true, tipoDocumento: true } } }
    }),
    prisma.cobranca.findMany({
      where: { dataPago: { gte: inicio, lt: fim }, parcelas: { none: {} }, cliente: userFilter },
      select: { valor: true, pago: true, valorPago: true, dataPago: true, comissao: true, tipoDocumento: true }
    }),
    prisma.premioMensal.findMany(),
    prisma.premioTrimestral.findMany(),
    prisma.premioAnual.findMany()
  ])

  const linhas = MESES.map((nome, i) => {
    const bruto = Number(vendas.find(v => v.mes === i + 1)?._sum.total ?? 0)
    const dev = devolucoes.filter(d => d.venda.mes === i + 1)
      .reduce((s, d) => s + Number(d.totalDevolvido ?? 0) - Number(d.totalSubstituido ?? 0), 0)
    const comissao = (ci: boolean) => cent(
      parcelas.filter(p => new Date(p.dataPago!).getMonth() === i && (p.cobranca.tipoDocumento === "CONSUMO_INTERNO") === ci)
        .reduce((s, p) => s + comissaoGanha(p.cobranca, Number(p.valor)), 0) +
      cobrancas.filter(c => (c.tipoDocumento === "CONSUMO_INTERNO") === ci)
        .reduce((s, c) => s + comissaoGanha(c, pagoNoMes(c, ano, i)), 0)
    )
    const vendasMes = cent(bruto - dev)
    return { nome, vendas: vendasMes, comissao: comissao(false), comissaoCI: comissao(true), premio: premio(pMensal, vendasMes) }
  })
  const trimestres = [0, 1, 2, 3].map(t => {
    const vendasT = cent(linhas.slice(t * 3, t * 3 + 3).reduce((s, l) => s + l.vendas, 0))
    return { vendas: vendasT, premio: premio(pTrimestral, vendasT) }
  })
  const soma = (k: "vendas" | "comissao" | "comissaoCI" | "premio") => cent(linhas.reduce((s, l) => s + l[k], 0))
  const vendasAno = soma("vendas")
  const premioAno = premio(pAnual, vendasAno)
  const premiosTrim = trimestres.reduce((s, t) => s + t.premio, 0)
  const comPremios = !!userFilter.userId
  const totalPremios = soma("premio") + premiosTrim + premioAno

  const eur = (v: number) => (v ? formatCurrency(v) : "—")
  const th = "px-2 py-2 text-right font-medium md:px-3"
  const td = "px-2 py-2 text-right tabular-nums md:px-3"
  const ci = "hidden md:table-cell"

  return (
    <section className="mb-8 rounded-lg border border-border bg-card p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-foreground">Comissões e prémios de {ano}</h2>
        <nav className="flex gap-1" aria-label="Ano">
          {anos.map(a => (
            <Link key={a} href={`/comissoes?ano=${a}`}
              className={`rounded-md px-3 py-1.5 text-sm ${a === ano ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground hover:bg-secondary/80"}`}
              aria-current={a === ano ? "page" : undefined}>
              {a}
            </Link>
          ))}
        </nav>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Total label="Comissões do ano" valor={soma("comissao")} />
        <Total label="Comissões C.I." valor={soma("comissaoCI")} />
        {comPremios && <Total label="Prémios do ano" valor={totalPremios} />}
        {comPremios && <Total label="Total do ano" valor={soma("comissao") + soma("comissaoCI") + totalPremios} destaque />}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th className="px-2 py-2 md:px-3 text-left font-medium">Mês</th>
              <th className={th}>Vendas</th>
              <th className={th}>Comissão</th>
              <th className={`${th} ${ci}`}>Comissão C.I.</th>
              {comPremios && <th className={th}>Prémio</th>}
            </tr>
          </thead>
          <tbody>
            {linhas.map((l, i) => (
              <Fragment key={l.nome}>
                <tr className="border-b border-border/50">
                  <td className="px-2 py-2 md:px-3 text-foreground">{l.nome}</td>
                  <td className={td}>{eur(l.vendas)}</td>
                  <td className={`${td} font-semibold text-foreground`}>{eur(l.comissao)}</td>
                  <td className={`${td} ${ci}`}>{eur(l.comissaoCI)}</td>
                  {comPremios && <td className={`${td} text-foreground`}>{eur(l.premio)}</td>}
                </tr>
                {i % 3 === 2 && (
                  <tr className="border-b border-border bg-secondary/40 text-muted-foreground">
                    <td className="px-2 py-2 md:px-3"><span className="md:hidden">T{(i + 1) / 3}</span><span className="hidden md:inline">{(i + 1) / 3}.º trimestre</span></td>
                    <td className={td}>{eur(trimestres[(i - 2) / 3].vendas)}</td>
                    <td className={td}>{eur(cent(linhas.slice(i - 2, i + 1).reduce((s, x) => s + x.comissao, 0)))}</td>
                    <td className={`${td} ${ci}`}>{eur(cent(linhas.slice(i - 2, i + 1).reduce((s, x) => s + x.comissaoCI, 0)))}</td>
                    {comPremios && <td className={`${td} font-semibold text-foreground`}>{eur(trimestres[(i - 2) / 3].premio)}</td>}
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
          <tfoot className="font-semibold text-foreground">
            <tr>
              <td className="px-2 py-2 md:px-3">Ano</td>
              <td className={td}>{eur(vendasAno)}</td>
              <td className={td}>{eur(soma("comissao"))}</td>
              <td className={`${td} ${ci}`}>{eur(soma("comissaoCI"))}</td>
              {comPremios && <td className={td}>{eur(premioAno)}</td>}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        A comissão conta no mês em que a fatura ou prestação foi paga. Os prémios contam pelas vendas do mês, do trimestre e do ano (na linha Ano, o prémio anual).
        {!comPremios && " Escolha um vendedor para ver os prémios."}
      </p>
    </section>
  )
}

function Total({ label, valor, destaque }: { label: string; valor: number; destaque?: boolean }) {
  return (
    <div className={`rounded-md p-3 ${destaque ? "bg-primary/10" : "bg-secondary/40"}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-bold tabular-nums text-foreground">{formatCurrency(cent(valor))}</div>
    </div>
  )
}
