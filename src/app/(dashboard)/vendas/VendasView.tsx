"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import Swal from "sweetalert2"
import { formatCurrency } from "@/lib/utils"
import DevolucaoForm from "@/components/DevolucaoForm"
import DevolucaoList from "@/components/DevolucaoList"
import ProductPicker from "@/components/ProductPicker"
import type { DevolucaoWithRelations } from "@/types/devolucao"
import StatCard from "@/components/ui/StatCard"
import VariosCard, { type VariosProgressItem } from "./VariosCard"

async function erroDoServidor(res: Response, fallback: string) {
  const data = await res.json().catch(() => ({}))
  Swal.fire({ icon: "error", title: "Erro", text: data.error || fallback, confirmButtonColor: "#b8860b" })
}

type ItemDevolucaoRef = {
  id: string
  quantidade: unknown
}

type ItemVenda = {
  id: string
  produtoId: string
  quantidade: unknown
  precoUnit: unknown
  subtotal: unknown
  produto: {
    id: string
    nome: string
    codigo: string | null
  }
  devolucoes?: ItemDevolucaoRef[]
}

type CampanhaOuVarioProduto = {
  produtoId: string | null
  nome: string
  preco: number
  quantidade: number
}

type ObjetivoVario = {
  id: string
  titulo: string
  mes: number
  ano: number
  produtos: CampanhaOuVarioProduto[]
}

type Campanha = {
  id: string
  titulo: string
  mes: number
  ano: number
  recorrente?: boolean
  produtos: CampanhaOuVarioProduto[]
}

type SaleMode = 'normal' | 'campanha' | 'varios'

type Venda = {
  id: string
  clienteId: string
  objetivoVarioId: string | null
  objetivoVarioValor: number | null
  valor1: unknown
  valor2: unknown
  total: unknown
  mes: number
  ano: number
  notas: string | null
  tipoDocumento: "FATURA" | "CONSUMO_INTERNO"
  cliente: {
    id: string
    nome: string
    codigo: string | null
    saldoCredito?: number | null
  }
  objetivoVario?: {
    id: string
    titulo: string
  } | null
  campanhas?: {
    id: string
    quantidade: number
    campanha: {
      id: string
      titulo: string
    }
  }[]
  itens?: ItemVenda[]
  devolucoes?: DevolucaoWithRelations[]
  incidencias?: {
    id: string
    valor: number
    motivo: string
    notas: string | null
    dataRegisto: string
    aplicadoACredito?: boolean
    cobrancaId?: string | null
    cobranca?: {
      id: string
      fatura: string | null
      valor: number
      estado: string
    } | null
  }[]
  cobranca?: {
    id: string
    fatura: string | null
    valor: number
    valorPago: number | null
    pago: boolean
    estado: string
    numeroParcelas: number
    creditoAplicado: number | null
    valorSemIva?: number | null
    dataEmissao?: string | Date | null
  } | null
}

type Cliente = {
  id: string
  nome: string
  codigo: string | null
  saldoCredito?: number | null
}

type ProdutoItem = {
  id: string
  nome: string
  codigo: string | null
  categoria: string | null
  preco: string | null
}

type FormItem = {
  produtoId: string
  quantidade: string
  precoUnit: string
}

type Props = {
  vendas: Venda[]
  clientes: Cliente[]
  produtos: ProdutoItem[]
  objetivosVarios: ObjetivoVario[]
  campanhas: Campanha[]
  objetivo: number | null
  objetivoTrimestral: number | null
  totalTrimestre: number
  trimestre: number
  total: number
  variosProgress: VariosProgressItem[]
  mes: number
  ano: number
  meses: string[]
}

// VAT rate in Portugal
const IVA_RATE = 0.23

// Calculate VAT values from ex-VAT total
function calcularIVA(totalSemIVA: number) {
  const iva = totalSemIVA * IVA_RATE
  const comIVA = totalSemIVA + iva
  return { semIVA: totalSemIVA, iva, comIVA }
}

// Calculate net total for a venda (accounting for returns)
function calcularTotalLiquido(venda: Venda): number {
  const vendaTotal = Number(venda.total)
  
  const totalDevolvido = venda.devolucoes?.reduce((sum, d) => sum + Number(d.totalDevolvido), 0) || 0
  const totalSubstituido = venda.devolucoes?.reduce((sum, d) => sum + Number(d.totalSubstituido), 0) || 0
  const totalIncidencias = venda.incidencias?.reduce((sum, inc) => sum + Number(inc.valor), 0) || 0

  return vendaTotal - totalDevolvido + totalSubstituido - totalIncidencias
}

export default function VendasView({ vendas: initialVendas, clientes, produtos, objetivosVarios, campanhas, objetivo, objetivoTrimestral, totalTrimestre, trimestre, total, variosProgress, mes, ano, meses }: Props) {
  const router = useRouter()
  // Local state for vendas to ensure immediate UI updates
  const [vendas, setVendas] = useState(initialVendas)
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Sync local state when props change (e.g., month navigation)
  useEffect(() => {
    setVendas(initialVendas)
  }, [initialVendas])
  const [selectedClienteId, setSelectedClienteId] = useState<string>("")
  const [clienteSearch, setClienteSearch] = useState("")
  const [showClienteDropdown, setShowClienteDropdown] = useState(false)
  const clienteDropdownRef = useRef<HTMLDivElement>(null)

  // Close cliente dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (clienteDropdownRef.current && !clienteDropdownRef.current.contains(event.target as Node)) {
        setShowClienteDropdown(false)
      }
    }
    if (showClienteDropdown) {
      document.addEventListener("mousedown", handleClickOutside)
      return () => document.removeEventListener("mousedown", handleClickOutside)
    }
  }, [showClienteDropdown])

  const [selectedObjetivoVarioId, setSelectedObjetivoVarioId] = useState<string>("")
  const [objetivoVarioValor, setObjetivoVarioValor] = useState<string>("")
  const [selectedCampanhas, setSelectedCampanhas] = useState<{ id: string; quantidade: number }[]>([])
  const [formItems, setFormItems] = useState<FormItem[]>([])
  const [useItems, setUseItems] = useState(false) // Default to manual value mode
  const [saleMode, setSaleMode] = useState<SaleMode>('normal')
  const [notas, setNotas] = useState("")
  const [valor1, setValor1] = useState("")
  const [valor2, setValor2] = useState("")
  const [tipoDocumento, setTipoDocumento] = useState<"FATURA" | "CONSUMO_INTERNO">("FATURA")

  // Sale month/year (allows creating sales for a different month than the one being viewed)
  const [formMes, setFormMes] = useState(mes)
  const [formAno, setFormAno] = useState(ano)
  // Only the sale month's campaigns (plus recurring ones and any already on the sale being edited): past months are noise
  const campanhasDoMes = campanhas.filter(c => c.recorrente || (c.mes === formMes && c.ano === formAno) || selectedCampanhas.some(sc => sc.id === c.id))

  // Cobranca state
  const [criarCobranca, setCriarCobranca] = useState(true)
  const [cobrancaParcelas, setCobrancaParcelas] = useState("1")
  const [cobrancaDataEmissao, setCobrancaDataEmissao] = useState("")
  const [cobrancaFatura, setCobrancaFatura] = useState("")
  const [editarCobranca, setEditarCobranca] = useState(false)

  // Returns state
  const [showDevolucaoForm, setShowDevolucaoForm] = useState(false)
  const [selectedVendaForDevolucao, setSelectedVendaForDevolucao] = useState<Venda | null>(null)
  const [expandedDevolucoes, setExpandedDevolucoes] = useState<string | null>(null)

  // Incidencias state
  const [showIncidenciaForm, setShowIncidenciaForm] = useState(false)
  const [selectedVendaForIncidencia, setSelectedVendaForIncidencia] = useState<Venda | null>(null)
  const [editingIncidenciaId, setEditingIncidenciaId] = useState<string | null>(null)
  const [incidenciaValor, setIncidenciaValor] = useState("")
  const [incidenciaMotivo, setIncidenciaMotivo] = useState("")
  const [incidenciaNotas, setIncidenciaNotas] = useState("")
  const [incidenciaAplicarCredito, setIncidenciaAplicarCredito] = useState(true)
  const [incidenciaAjustarCobranca, setIncidenciaAjustarCobranca] = useState(false)

  // Calculate total liquido (accounting for returns)
  const totalLiquido = useMemo(() => {
    return vendas.reduce((sum, v) => sum + calcularTotalLiquido(v), 0)
  }, [vendas])

  const progresso = objetivo ? (totalLiquido / objetivo) * 100 : 0
  const falta = objetivo ? objetivo - totalLiquido : 0
  const progressoTrimestral = objetivoTrimestral ? (totalTrimestre / objetivoTrimestral) * 100 : 0
  const faltaTrimestral = objetivoTrimestral ? objetivoTrimestral - totalTrimestre : 0

  // Calculate totals with VAT (totalLiquido is ex-VAT)
  const { semIVA: totalSemIVA, iva: totalIVA, comIVA: totalComIVA } = calcularIVA(totalLiquido)

  // Calculate items total
  const itemsTotal = useMemo(() => {
    return formItems.reduce((sum, item) => {
      const qty = parseFloat(item.quantidade) || 0
      const price = parseFloat(item.precoUnit) || 0
      return sum + (qty * price)
    }, 0)
  }, [formItems])

  // Calculate manual values total
  const manualTotal = useMemo(() => {
    return parseFloat(valor1) || 0
  }, [valor1])

  // Get last prices from previous sales (fallback when product has no price)
  const lastPrices = useMemo(() => {
    const prices: Record<string, string> = {}
    vendas.forEach(v => {
      if (v.itens) {
        v.itens.forEach(item => {
          prices[item.produtoId] = String(Number(item.precoUnit))
        })
      }
    })
    return prices
  }, [vendas])

  // Get recently used product IDs (most frequently used in recent sales)
  const recentProductIds = useMemo(() => {
    const productCounts: Record<string, number> = {}
    vendas.slice(0, 20).forEach(v => {
      if (v.itens) {
        v.itens.forEach(item => {
          productCounts[item.produtoId] = (productCounts[item.produtoId] || 0) + 1
        })
      }
    })
    // Sort by frequency and return top 8
    return Object.entries(productCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([id]) => id)
  }, [vendas])

  // Get client's purchase history for upsell suggestions
  const clientPurchaseHistory = useMemo(() => {
    if (!selectedClienteId) return { purchased: new Set<string>(), neverPurchased: [] as ProdutoItem[] }

    const purchasedProductIds = new Set<string>()
    vendas.forEach(v => {
      if (v.clienteId === selectedClienteId && v.itens) {
        v.itens.forEach(item => purchasedProductIds.add(item.produtoId))
      }
    })

    const neverPurchased = produtos.filter(p => !purchasedProductIds.has(p.id))

    return { purchased: purchasedProductIds, neverPurchased }
  }, [selectedClienteId, vendas, produtos])

  // Products with fallback prices for ProductPicker
  const produtosWithPrices = useMemo(() => {
    return produtos.map(p => ({
      ...p,
      preco: p.preco || lastPrices[p.id] || null
    }))
  }, [produtos, lastPrices])

  // Filtered clients for search
  const filteredClientes = useMemo(() => {
    if (!clienteSearch.trim()) return clientes
    const search = clienteSearch.toLowerCase()
    return clientes.filter(c =>
      c.nome.toLowerCase().includes(search) ||
      (c.codigo && c.codigo.toLowerCase().includes(search))
    )
  }, [clientes, clienteSearch])

  // Reset form when closing modal
  function resetForm() {
    setSelectedClienteId("")
    setClienteSearch("")
    setShowClienteDropdown(false)
    setSelectedObjetivoVarioId("")
    setObjetivoVarioValor("")
    setSelectedCampanhas([])
    setFormItems([])
    setUseItems(false)
    setSaleMode('normal')
    setNotas("")
    setValor1("")
    setValor2("")
    setTipoDocumento("FATURA")
    setFormMes(mes)
    setFormAno(ano)
    setCriarCobranca(true)
    setCobrancaParcelas("1")
    setCobrancaDataEmissao("")
    setCobrancaFatura("")
    setEditarCobranca(false)
    setEditingId(null)
  }

  function closeModal() {
    setShowModal(false)
    resetForm()
  }

  function openNewSale() {
    resetForm()
    setFormItems([{ produtoId: "", quantidade: "1", precoUnit: "" }]) // Start with one empty item
    setShowModal(true)
  }

  // Dashboard "Nova venda" button links here with ?nova=1
  const searchParams = useSearchParams()
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-off open on arrival
    if (searchParams.get("nova") === "1") { openNewSale(); router.replace("/vendas") }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function openEditSale(venda: Venda) {
    setEditingId(venda.id)
    setSelectedClienteId(venda.clienteId)
    setSelectedObjetivoVarioId(venda.objetivoVarioId || "")
    setObjetivoVarioValor(venda.objetivoVarioValor ? String(venda.objetivoVarioValor) : "")
    setSelectedCampanhas(venda.campanhas?.map(c => ({ id: c.campanha.id, quantidade: c.quantidade || 1 })) || [])
    setNotas(venda.notas || "")
    setTipoDocumento(venda.tipoDocumento || "FATURA")
    setFormMes(venda.mes)
    setFormAno(venda.ano)

    // Populate cobranca fields if exists
    if (venda.cobranca) {
      setCobrancaFatura(venda.cobranca.fatura || "")
      setCobrancaParcelas(String(venda.cobranca.numeroParcelas || 1))
      setEditarCobranca(false)
    } else {
      setCobrancaFatura("")
      setCobrancaParcelas("1")
      setCriarCobranca(true)
    }

    if (venda.itens && venda.itens.length > 0) {
      setUseItems(true)
      setFormItems(venda.itens.map(item => ({
        produtoId: item.produtoId,
        quantidade: String(Number(item.quantidade)),
        precoUnit: String(Number(item.precoUnit))
      })))
      setValor1("")
      setValor2("")
    } else {
      setUseItems(false)
      setFormItems([])
      setValor1(venda.valor1 ? String(venda.valor1) : "")
      setValor2(venda.valor2 ? String(venda.valor2) : "")
    }

    // Detect sale mode from existing data
    // If has campanhas and items came from them → campanha mode
    // If has objetivo vário and items → varios mode
    // Otherwise → normal mode
    if (venda.campanhas && venda.campanhas.length > 0 && !venda.valor1 && venda.itens && venda.itens.length > 0) {
      setSaleMode('campanha')
    } else if (venda.objetivoVarioId && venda.itens && venda.itens.length > 0 && !venda.valor1) {
      setSaleMode('varios')
    } else {
      setSaleMode('normal')
    }

    setShowModal(true)
  }

  function addItem() {
    setFormItems([...formItems, { produtoId: "", quantidade: "1", precoUnit: "" }])
  }

  function removeItem(index: number) {
    setFormItems(formItems.filter((_, i) => i !== index))
  }

  function updateItem(index: number, field: keyof FormItem, value: string, price?: string | null) {
    const updated = [...formItems]
    updated[index] = { ...updated[index], [field]: value }

    // Auto-fill price when product is selected (only if price is empty)
    if (field === "produtoId" && value && !updated[index].precoUnit) {
      if (price) {
        updated[index].precoUnit = price
      } else {
        const produto = produtos.find(p => p.id === value)
        if (produto?.preco) {
          updated[index].precoUnit = produto.preco
        } else if (lastPrices[value]) {
          updated[index].precoUnit = lastPrices[value]
        }
      }
    }

    setFormItems(updated)
  }

  // Auto-populate formItems from campaign or objetivo vário products
  function populateItemsFromSource(products: CampanhaOuVarioProduto[], multiplier: number = 1) {
    const items: FormItem[] = products.map(p => ({
      produtoId: p.produtoId || "",
      quantidade: String(p.quantidade * multiplier),
      precoUnit: String(p.preco)
    }))
    setFormItems(items)
    setUseItems(true)
  }

  // Handle sale mode change
  function handleSaleModeChange(mode: SaleMode) {
    setSaleMode(mode)
    // Reset items and selections when switching modes
    setFormItems([])
    setSelectedCampanhas([])
    setSelectedObjetivoVarioId("")
    setObjetivoVarioValor("")
    setValor1("")
    setValor2("")

    if (mode === 'normal') {
      setUseItems(false)
      setFormItems([{ produtoId: "", quantidade: "1", precoUnit: "" }])
    } else {
      setUseItems(true)
    }
  }

  // When campanhas selection changes in campanha mode, auto-populate items
  function handleCampanhaModeSelection(newSelectedCampanhas: { id: string; quantidade: number }[]) {
    setSelectedCampanhas(newSelectedCampanhas)
    // Merge all products from selected campaigns with quantity multipliers
    const allItems: FormItem[] = []
    newSelectedCampanhas.forEach(sc => {
      const campanha = campanhas.find(c => c.id === sc.id)
      if (campanha) {
        campanha.produtos.forEach(p => {
          allItems.push({
            produtoId: p.produtoId || "",
            quantidade: String(p.quantidade * sc.quantidade),
            precoUnit: String(p.preco)
          })
        })
      }
    })
    setFormItems(allItems)
  }

  // When objetivo vário selection changes in varios mode, auto-populate items
  function handleVariosModeSelection(objetivoId: string) {
    setSelectedObjetivoVarioId(objetivoId)
    if (!objetivoId) {
      setFormItems([])
      setObjetivoVarioValor("")
      return
    }
    const objetivo = objetivosVarios.find(o => o.id === objetivoId)
    if (objetivo) {
      populateItemsFromSource(objetivo.produtos)
    }
  }

  function navigateMonth(direction: number) {
    let newMes = mes + direction
    let newAno = ano

    if (newMes < 1) {
      newMes = 12
      newAno--
    } else if (newMes > 12) {
      newMes = 1
      newAno++
    }

    router.push(`/vendas?mes=${newMes}&ano=${newAno}`)
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)

    // Build items array if using items mode
    const itens = useItems ? formItems
      .filter(item => item.produtoId && item.quantidade && item.precoUnit)
      .map(item => ({
        produtoId: item.produtoId,
        quantidade: parseFloat(item.quantidade),
        precoUnit: parseFloat(item.precoUnit)
      })) : []

    const existingCobranca = editingId ? vendas.find(v => v.id === editingId)?.cobranca : null

    const data = {
      clienteId: selectedClienteId,
      tipoDocumento,
      objetivoVarioId: selectedObjetivoVarioId || null,
      objetivoVarioValor: selectedObjetivoVarioId && objetivoVarioValor ? parseFloat(objetivoVarioValor) : null,
      campanhas: selectedCampanhas.length > 0 ? selectedCampanhas : null,
      valor1: !useItems && valor1 ? parseFloat(valor1) : null,
      valor2: null,
      notas: notas || null,
      itens,
      mes: formMes,
      ano: formAno,
      // Cobranca data - for new vendas or editing vendas without cobranca
      criarCobranca: criarCobranca && !existingCobranca,
      cobranca: criarCobranca && !existingCobranca ? {
        numeroParcelas: parseInt(cobrancaParcelas) || 1,
        dataEmissao: cobrancaDataEmissao || null,
        fatura: cobrancaFatura || null,
        incluirObjetivoVario: selectedObjetivoVarioId && objetivoVarioValor ? true : false
      } : null,
      // Update existing cobranca when editing (always send fatura update)
      atualizarCobranca: editingId && existingCobranca ? {
        id: existingCobranca.id,
        fatura: cobrancaFatura || null
      } : null
    }

    try {
      const url = editingId ? `/api/vendas/${editingId}` : "/api/vendas"
      const method = editingId ? "PUT" : "POST"

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data)
      })

      if (res.ok) {
        const updatedVenda = await res.json()
        // Update local state immediately (only if sale belongs to currently viewed month)
        if (editingId) {
          if (formMes === mes && formAno === ano) {
            setVendas(prev => prev.map(v => v.id === editingId ? updatedVenda : v))
          } else {
            // Sale moved to a different month — remove from current view
            setVendas(prev => prev.filter(v => v.id !== editingId))
          }
        } else {
          if (formMes === mes && formAno === ano) {
            setVendas(prev => [...prev, updatedVenda])
          }
        }
        closeModal()
        router.refresh() // Backup sync with server
        const differentMonth = formMes !== mes || formAno !== ano
        Swal.fire({
          icon: "success",
          title: editingId ? "Venda atualizada" : "Venda criada",
          text: differentMonth
            ? `Venda registada em ${meses[formMes]} ${formAno}.`
            : editingId ? "A venda foi atualizada com sucesso." : "A venda foi criada com sucesso.",
          confirmButtonColor: "#b8860b",
          timer: 2500
        })
      } else {
        const error = await res.json()
        Swal.fire({
          icon: "error",
          title: "Erro",
          text: error.error || "Erro ao guardar venda",
          confirmButtonColor: "#b8860b"
        })
      }
    } catch {
      Swal.fire({
        icon: "error",
        title: "Erro",
        text: "Erro ao guardar venda",
        confirmButtonColor: "#b8860b"
      })
    } finally {
      setLoading(false)
    }
  }

  async function handleDelete(id: string) {
    const result = await Swal.fire({
      title: "Eliminar venda?",
      text: "Tem a certeza que quer eliminar esta venda?",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#c41e3a",
      cancelButtonColor: "#666666",
      confirmButtonText: "Sim, eliminar",
      cancelButtonText: "Cancelar"
    })

    if (!result.isConfirmed) return

    try {
      const res = await fetch(`/api/vendas/${id}`, { method: "DELETE" })
      if (res.ok) {
        // Update local state immediately
        setVendas(prev => prev.filter(v => v.id !== id))
        router.refresh() // Backup sync with server
        Swal.fire({
          icon: "success",
          title: "Venda eliminada",
          text: "A venda foi eliminada com sucesso.",
          confirmButtonColor: "#b8860b",
          timer: 2000
        })
      } else {
        await erroDoServidor(res, "Erro ao eliminar venda")
      }
    } catch {
      Swal.fire({
        icon: "error",
        title: "Erro",
        text: "Erro ao eliminar venda",
        confirmButtonColor: "#b8860b"
      })
    }
  }

  // Returns handlers
  function openDevolucaoForm(venda: Venda) {
    setSelectedVendaForDevolucao(venda)
    setShowDevolucaoForm(true)
  }

  function closeDevolucaoForm() {
    setSelectedVendaForDevolucao(null)
    setShowDevolucaoForm(false)
  }

  function openIncidenciaForm(venda: Venda) {
    setSelectedVendaForIncidencia(venda)
    setIncidenciaValor("")
    setIncidenciaMotivo("")
    setIncidenciaNotas("")
    setShowIncidenciaForm(true)
  }

  function closeIncidenciaForm() {
    setSelectedVendaForIncidencia(null)
    setShowIncidenciaForm(false)
    setEditingIncidenciaId(null)
    setIncidenciaValor("")
    setIncidenciaMotivo("")
    setIncidenciaNotas("")
    setIncidenciaAplicarCredito(true)
    setIncidenciaAjustarCobranca(false)
  }

  function openEditIncidencia(venda: Venda, inc: NonNullable<Venda["incidencias"]>[number]) {
    setSelectedVendaForIncidencia(venda)
    setEditingIncidenciaId(inc.id)
    setIncidenciaValor(String(inc.valor))
    setIncidenciaMotivo(inc.motivo)
    setIncidenciaNotas(inc.notas || "")
    setIncidenciaAplicarCredito(inc.aplicadoACredito ?? true)
    setIncidenciaAjustarCobranca(false)
    setShowIncidenciaForm(true)
  }

  async function handleIncidenciaSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedVendaForIncidencia) return

    try {
      if (editingIncidenciaId) {
        // Update existing
        const res = await fetch(`/api/incidencias/${editingIncidenciaId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            valor: parseFloat(incidenciaValor),
            motivo: incidenciaMotivo,
            notas: incidenciaNotas || null,
          })
        })
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Não foi possível atualizar a nota de crédito.")

        closeIncidenciaForm()
        refetchVendas()

        Swal.fire({
          icon: "success",
          title: "Nota de Crédito Atualizada",
          text: "A nota de crédito foi atualizada com sucesso.",
          confirmButtonColor: "#b8860b",
          timer: 2000,
          showConfirmButton: false
        })
      } else {
        // Create new
        const res = await fetch("/api/incidencias", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vendaId: selectedVendaForIncidencia.id,
            valor: parseFloat(incidenciaValor),
            motivo: incidenciaMotivo,
            notas: incidenciaNotas || null,
            cobrancaId: selectedVendaForIncidencia.cobranca?.id || null,
            aplicadoACredito: incidenciaAplicarCredito,
            ajustarCobranca: incidenciaAjustarCobranca
          })
        })

        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Não foi possível registar a nota de crédito.")

        closeIncidenciaForm()
        refetchVendas()

        const creditoMsg = incidenciaAplicarCredito
          ? " O valor foi adicionado ao saldo de crédito do cliente."
          : ""
        const cobrancaMsg = incidenciaAjustarCobranca && selectedVendaForIncidencia.cobranca
          ? " O valor da cobrança foi ajustado."
          : ""

        Swal.fire({
          icon: "success",
          title: "Nota de Crédito Registada",
          text: `A nota de crédito foi registada com sucesso.${creditoMsg}${cobrancaMsg}`,
          confirmButtonColor: "#b8860b",
          timer: 3000,
          showConfirmButton: false
        })
      }
    } catch (error) {
      console.error("Error saving incidencia:", error)
      Swal.fire({
        icon: "error",
        title: "Erro",
        text: error instanceof Error ? error.message : "Não foi possível guardar a nota de crédito.",
        confirmButtonColor: "#b8860b"
      })
    }
  }

  async function handleDeleteIncidencia(incidenciaId: string) {
    const result = await Swal.fire({
      title: "Eliminar Incidencia?",
      text: "Esta ação não pode ser revertida.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#dc2626",
      cancelButtonColor: "#6b7280",
      confirmButtonText: "Sim, eliminar",
      cancelButtonText: "Cancelar"
    })

    if (!result.isConfirmed) return

    try {
      const res = await fetch(`/api/incidencias/${incidenciaId}`, { method: "DELETE" })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Não foi possível eliminar a incidência.")

      refetchVendas()
      Swal.fire({
        icon: "success",
        title: "Eliminada",
        text: "A incidência foi eliminada.",
        confirmButtonColor: "#b8860b",
        timer: 1500,
        showConfirmButton: false
      })
    } catch (error) {
      console.error("Error deleting incidencia:", error)
      Swal.fire({
        icon: "error",
        title: "Erro",
        text: error instanceof Error ? error.message : "Não foi possível eliminar a incidência.",
        confirmButtonColor: "#b8860b"
      })
    }
  }


  // Refetch vendas from API (for complex updates like devolucoes)
  async function refetchVendas() {
    try {
      const res = await fetch(`/api/vendas?mes=${mes}&ano=${ano}`)
      if (res.ok) {
        const data = await res.json()
        setVendas(data)
      }
    } catch (err) {
      console.error("Error refetching vendas:", err)
    }
    router.refresh() // Backup sync
  }

  function handleDevolucaoSuccess() {
    closeDevolucaoForm()
    refetchVendas()
    Swal.fire({
      icon: "success",
      title: "Devolucao registada",
      text: "A devolução foi registada com sucesso.",
      confirmButtonColor: "#b8860b",
      timer: 2000
    })
  }

  async function handleDevolucaoStatusChange(devolucaoId: string, estado: "PENDENTE" | "PROCESSADA" | "CANCELADA") {
    try {
      const res = await fetch(`/api/devolucoes/${devolucaoId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado })
      })
      if (res.ok) refetchVendas()
      else await erroDoServidor(res, "Erro ao atualizar devolução")
    } catch (err) {
      console.error("Error updating devolucao status:", err)
    }
  }

  async function handleDevolucaoDelete(devolucaoId: string) {
    const result = await Swal.fire({
      title: "Eliminar devolução?",
      text: "Tem a certeza que quer eliminar esta devolução?",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#c41e3a",
      cancelButtonColor: "#666666",
      confirmButtonText: "Sim, eliminar",
      cancelButtonText: "Cancelar"
    })

    if (!result.isConfirmed) return

    try {
      const res = await fetch(`/api/devolucoes/${devolucaoId}`, { method: "DELETE" })
      if (res.ok) {
        refetchVendas()
        Swal.fire({
          icon: "success",
          title: "Devolução eliminada",
          text: "A devolução foi eliminada com sucesso.",
          confirmButtonColor: "#b8860b",
          timer: 2000
        })
      } else {
        await erroDoServidor(res, "Erro ao eliminar devolução")
      }
    } catch (err) {
      console.error("Error deleting devolucao:", err)
    }
  }

  // Prepare items for devolucao form
  function prepareItensParaDevolucao(venda: Venda) {
    if (!venda.itens) return []

    return venda.itens.map(item => {
      const quantidadeDevolvida = (item.devolucoes || []).reduce(
        (sum, d) => sum + Number(d.quantidade),
        0
      )
      const quantidadeDisponivel = Number(item.quantidade) - quantidadeDevolvida

      return {
        id: item.id,
        produtoId: item.produtoId,
        produto: item.produto,
        quantidade: Number(item.quantidade),
        precoUnit: Number(item.precoUnit),
        subtotal: Number(item.subtotal),
        quantidadeDevolvida,
        quantidadeDisponivel
      }
    })
  }

  const currentTotal = useItems ? itemsTotal : manualTotal

  return (
    <div>
      {/* Navigation and Summary */}
      <div className="bg-card rounded-2xl shadow-sm p-4 md:p-6 mb-6 border border-border">
        {/* Year and Month Selectors */}
        <div className="flex flex-wrap items-center justify-center gap-2 md:gap-3 mb-4 md:mb-6">
          <div className="flex items-center gap-2 bg-secondary px-3 py-1.5 rounded-xl border border-border">
            <label className="text-xs md:text-sm font-semibold text-muted-foreground">Ano:</label>
            <select
              value={ano}
              onChange={(e) => router.push(`/vendas?mes=${mes}&ano=${e.target.value}`)}
              className="px-2 md:px-3 py-1.5 md:py-2 border-0 rounded-lg text-primary font-bold focus:ring-2 focus:ring-primary outline-none bg-card text-sm md:text-base"
            >
              {Array.from({ length: new Date().getFullYear() - 2021 }, (_, i) => 2023 + i).map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2 bg-secondary px-3 py-1.5 rounded-xl border border-border">
            <label className="text-xs md:text-sm font-semibold text-muted-foreground">Mês:</label>
            <select
              value={mes}
              onChange={(e) => router.push(`/vendas?mes=${e.target.value}&ano=${ano}`)}
              className="px-2 md:px-3 py-1.5 md:py-2 border-0 rounded-lg text-primary font-bold focus:ring-2 focus:ring-primary outline-none bg-card text-sm md:text-base"
            >
              {meses.slice(1).map((m, i) => (
                <option key={i + 1} value={i + 1}>{m}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Month Navigation with Arrows */}
        <div className="flex items-center justify-between mb-4 md:mb-6">
          <button
            onClick={() => navigateMonth(-1)}
            className="flex items-center gap-1 md:gap-2 px-3 md:px-4 py-2 bg-card hover:bg-primary/5 rounded-xl transition text-foreground font-medium text-sm md:text-base border border-border/50 hover:border-primary/30"
          >
            <svg className="w-4 h-4 md:w-5 md:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            <span className="hidden sm:inline">Anterior</span>
          </button>
          <div className="text-center">
            <h2 className="text-lg md:text-xl font-bold text-foreground tracking-tight">{meses[mes]} {ano}</h2>
          </div>
          <button
            onClick={() => navigateMonth(1)}
            className="flex items-center gap-1 md:gap-2 px-3 md:px-4 py-2 bg-card hover:bg-primary/5 rounded-xl transition text-foreground font-medium text-sm md:text-base border border-border/50 hover:border-primary/30"
          >
            <span className="hidden sm:inline">Seguinte</span>
            <svg className="w-4 h-4 md:w-5 md:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>

        {/* VAT Summary Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 md:gap-4 mb-4 md:mb-6">
          <StatCard label="Sem IVA" value={`${formatCurrency(totalSemIVA)} €`} tone="none" />
          <StatCard label="IVA (23%)" value={`${formatCurrency(totalIVA)} €`} tone="none" />
          <div className="col-span-2 md:col-span-1">
            <StatCard label="Com IVA" value={`${formatCurrency(totalComIVA)} €`} />
          </div>
        </div>

        {/* Varios summary — hidden when no varios for this period */}
        <VariosCard items={variosProgress} mes={mes} ano={ano} meses={meses} />

        {/* Progress Bars */}
        {(objetivo || objetivoTrimestral) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {objetivo && (
              <div className="rounded-xl p-4 border bg-white dark:bg-card border-border">
                <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm mb-2">
                  <span className="font-medium text-foreground">Objetivo Mensal: {formatCurrency(objetivo)} €</span>
                  <span className={`font-bold ${progresso >= 100 ? "text-emerald-700 dark:text-emerald-400" : "text-orange-700 dark:text-orange-400"}`}>
                    {progresso >= 100 ? "Atingido!" : `Falta: ${formatCurrency(falta)} €`}
                  </span>
                </div>
                <div className="w-full bg-muted/50 rounded-full h-4 overflow-hidden">
                  <div
                    className={`h-4 rounded-full transition-all duration-500 ${progresso >= 100 ? "bg-gradient-to-r from-emerald-500 to-green-500" : "bg-gradient-to-r from-primary to-primary/80"}`}
                    style={{ width: `${Math.min(progresso, 100)}%` }}
                  />
                </div>
                <p className="text-center mt-2 text-sm font-semibold text-muted-foreground">{progresso.toFixed(1)}% do objetivo</p>
              </div>
            )}
            {objetivoTrimestral && (
              <div className="rounded-xl p-4 border bg-white dark:bg-card border-border">
                <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm mb-2">
                  <span className="font-medium text-foreground">{trimestre}º Trimestre: {formatCurrency(objetivoTrimestral)} €</span>
                  <span className={`font-bold ${progressoTrimestral >= 100 ? "text-emerald-700 dark:text-emerald-400" : "text-orange-700 dark:text-orange-400"}`}>
                    {progressoTrimestral >= 100 ? "Atingido!" : `Falta: ${formatCurrency(faltaTrimestral)} €`}
                  </span>
                </div>
                <div className="w-full bg-muted/50 rounded-full h-4 overflow-hidden">
                  <div
                    className={`h-4 rounded-full transition-all duration-500 ${progressoTrimestral >= 100 ? "bg-gradient-to-r from-emerald-500 to-green-500" : "bg-gradient-to-r from-blue-500 to-blue-400"}`}
                    style={{ width: `${Math.min(progressoTrimestral, 100)}%` }}
                  />
                </div>
                <p className="text-center mt-2 text-sm font-semibold text-muted-foreground">{formatCurrency(totalTrimestre)} € — {progressoTrimestral.toFixed(1)}% do objetivo</p>
              </div>
            )}
          </div>
        )}
      </div>


      {/* Add Sale Button */}
      <div className="flex justify-end mb-4 md:mb-6">
        <button
          onClick={openNewSale}
          className="bg-gradient-to-r from-primary to-primary/90 text-white px-4 md:px-6 py-2.5 md:py-3 rounded-xl font-semibold hover:from-primary-hover hover:to-primary transition-all flex items-center gap-2 shadow-lg shadow-primary/25 hover:shadow-xl hover:shadow-primary/30 text-sm md:text-base"
        >
          <svg className="w-5 h-5 md:w-6 md:h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          <span className="hidden sm:inline">Adicionar Venda</span>
          <span className="sm:hidden">Nova</span>
        </button>
      </div>

      {/* Sales Table - Desktop */}
      <div className="hidden md:block bg-card rounded-2xl shadow-sm overflow-hidden border border-border/50">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gradient-to-r from-secondary to-secondary/80 border-b border-border">
              <tr>
                <th className="px-4 lg:px-6 py-4 text-left text-xs font-bold text-muted-foreground uppercase tracking-wider">Cliente</th>
                <th className="px-4 py-4 text-left text-xs font-bold text-muted-foreground uppercase tracking-wider">Produtos</th>
                <th className="px-4 py-4 text-right text-xs font-bold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">Sem IVA</th>
                <th className="px-4 py-4 text-right text-xs font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider hidden lg:table-cell">IVA</th>
                <th className="px-4 py-4 text-right text-xs font-bold text-primary uppercase tracking-wider">Total</th>
                <th className="px-4 py-4 text-center text-xs font-bold text-muted-foreground uppercase tracking-wider">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {vendas.map((venda) => {
                const vendaTotal = Number(venda.total)
                const netTotal = calcularTotalLiquido(venda)
                const { semIVA, iva, comIVA } = calcularIVA(netTotal)
                const vendaTotalComIVA = calcularIVA(vendaTotal).comIVA
                const hasItems = venda.itens && venda.itens.length > 0
                const hasDevolucoes = venda.devolucoes && venda.devolucoes.length > 0
                const hasItemsForReturn = hasItems && venda.itens!.some(item => {
                  const devolvido = (item.devolucoes || []).reduce((sum, d) => sum + Number(d.quantidade), 0)
                  return Number(item.quantidade) > devolvido
                })
                const isExpanded = expandedDevolucoes === venda.id

                return (
                  <>
                    <tr key={venda.id} className={`hover:bg-primary/5 transition cursor-pointer ${hasDevolucoes ? "bg-orange-50/30 dark:bg-orange-900/5" : ""}`} onClick={() => openEditSale(venda)}>
                      <td className="px-4 lg:px-6 py-4">
                        <div className="font-semibold text-foreground">
                          {venda.cliente.nome}
                        </div>
                        {venda.cliente.codigo && (
                          <span className="text-muted-foreground text-sm">({venda.cliente.codigo})</span>
                        )}
                        <CobrancaDaVenda venda={venda} />
                        {hasDevolucoes && (
                          <span className="ml-2 px-1.5 py-0.5 text-xs font-medium bg-warning/10 text-warning rounded">
                            {venda.devolucoes!.length} dev.
                          </span>
                        )}
                        {Number(venda.cliente.saldoCredito || 0) > 0 && (
                          <span className="ml-2 px-1.5 py-0.5 text-xs font-medium bg-purple-500/10 text-purple-600 dark:text-purple-400 rounded">
                            {formatCurrency(Number(venda.cliente.saldoCredito))} € crédito
                          </span>
                        )}
                        {venda.tipoDocumento === "CONSUMO_INTERNO" && (
                          <span className="ml-2 px-1.5 py-0.5 text-xs font-bold bg-orange-500/10 text-orange-600 dark:text-orange-400 rounded">
                            C.I.
                          </span>
                        )}
                        {venda.objetivoVario && (
                          <div className="mt-1">
                            <span className="px-2 py-0.5 text-xs font-medium bg-purple-500/10 text-purple-600 dark:text-purple-400 rounded-full">
                              {venda.objetivoVario.titulo}
                              {venda.objetivoVarioValor && (
                                <span className="ml-1 font-bold">{formatCurrency(venda.objetivoVarioValor)} €</span>
                              )}
                            </span>
                          </div>
                        )}
                        {venda.campanhas && venda.campanhas.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {venda.campanhas.map((cv) => (
                              <span key={cv.id} className="px-2 py-0.5 text-xs font-medium bg-success/10 text-success rounded-full">
                                {cv.campanha.titulo}
                                {cv.quantidade > 1 && (
                                  <span className="ml-1 font-bold">x{cv.quantidade}</span>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4" onClick={(e) => e.stopPropagation()}>
                        {hasItems ? (
                          <div className="space-y-1">
                            {venda.itens!.slice(0, 3).map((item, idx) => (
                              <div key={idx} className="text-sm">
                                <span className="font-medium text-foreground">{item.produto.nome}</span>
                                <span className="text-muted-foreground ml-1">
                                  ({Number(item.quantidade)} x {formatCurrency(Number(item.precoUnit))} €)
                                </span>
                              </div>
                            ))}
                            {venda.itens!.length > 3 && (
                              <div className="text-sm text-primary font-medium">+{venda.itens!.length - 3} mais</div>
                            )}
                          </div>
                        ) : (
                          <div className="text-sm text-muted-foreground">
                            {venda.valor1 ? <div>{formatCurrency(Number(venda.valor1))} €</div> : <span>-</span>}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4 text-right text-muted-foreground font-medium hidden lg:table-cell">
                        {formatCurrency(semIVA)} €
                      </td>
                      <td className="px-4 py-4 text-right text-blue-600 font-medium hidden lg:table-cell">
                        {formatCurrency(iva)} €
                      </td>
                      <td className="px-4 py-4 text-right">
                        {hasDevolucoes ? (
                          <div>
                            <span className="text-sm text-muted-foreground line-through">{formatCurrency(vendaTotalComIVA)} €</span>
                            <br />
                            <span className="font-bold text-primary">{formatCurrency(comIVA)} €</span>
                          </div>
                        ) : (
                          <span className="font-bold text-primary">{formatCurrency(comIVA)} €</span>
                        )}
                      </td>
                      <td className="px-4 py-4" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-center gap-1">
                          {hasDevolucoes && (
                            <button
                              onClick={() => setExpandedDevolucoes(isExpanded ? null : venda.id)}
                              className={`p-2 rounded-lg transition ${isExpanded ? "bg-warning/10 text-warning" : "text-warning hover:bg-warning/10"}`}
                              title="Ver devoluções"
                            >
                              <svg className={`w-5 h-5 transition-transform ${isExpanded ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                              </svg>
                            </button>
                          )}
                          {hasItemsForReturn && (
                            <button
                              onClick={() => openDevolucaoForm(venda)}
                              className="p-2 text-orange-600 hover:bg-orange-100 dark:hover:bg-orange-900/30 rounded-lg transition"
                              title="Registar devolução"
                            >
                              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 15v-1a4 4 0 00-4-4H8m0 0l3 3m-3-3l3-3m9 14V5a2 2 0 00-2-2H6a2 2 0 00-2 2v16l4-2 4 2 4-2 4 2z" />
                              </svg>
                            </button>
                          )}
                          <button
                            onClick={() => openIncidenciaForm(venda)}
                            className="p-2 text-purple-600 hover:bg-purple-100 dark:hover:bg-purple-900/30 rounded-lg transition"
                            title="Registar incidência"
                          >
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                          </button>
                          <button
                            onClick={() => openEditSale(venda)}
                            className="p-2 text-blue-600 hover:bg-blue-100 dark:hover:bg-blue-900/30 rounded-lg transition"
                            title="Editar"
                          >
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                          </button>
                          <button
                            onClick={() => handleDelete(venda.id)}
                            className="p-2 text-red-600 hover:bg-red-100 dark:hover:bg-red-900/30 rounded-lg transition"
                            title="Eliminar"
                          >
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isExpanded && hasDevolucoes && (
                      <tr key={`${venda.id}-devolucoes`}>
                        <td colSpan={6} className="px-4 lg:px-6 py-4 bg-orange-50/50 dark:bg-orange-900/10">
                          <DevolucaoList
                            devolucoes={venda.devolucoes as DevolucaoWithRelations[]}
                            vendaTotal={vendaTotal}
                            onStatusChange={handleDevolucaoStatusChange}
                            onDelete={handleDevolucaoDelete}
                          />
                        </td>
                      </tr>
                    )}
                    {venda.incidencias && venda.incidencias.length > 0 && (
                      <tr key={`${venda.id}-incidencias`}>
                        <td colSpan={6} className="px-4 lg:px-6 py-4 bg-purple-50/50 dark:bg-purple-900/10">
                          <div>
                            <h4 className="text-sm font-semibold text-purple-700 dark:text-purple-300 mb-3 flex items-center gap-2">
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                              </svg>
                              Incidências ({venda.incidencias.length})
                            </h4>
                            <div className="space-y-2">
                              {venda.incidencias.map(inc => (
                                <div key={inc.id} className="flex items-center justify-between bg-white dark:bg-gray-800 rounded-lg p-3 shadow-sm">
                                  <div className="flex-1">
                                    <p className="font-medium text-gray-800 dark:text-gray-200">{inc.motivo}</p>
                                    {inc.notas && <p className="text-sm text-gray-500">{inc.notas}</p>}
                                    <p className="text-xs text-gray-400">{new Date(inc.dataRegisto).toLocaleDateString("pt-PT")}</p>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-purple-600 dark:text-purple-400">-{formatCurrency(Number(inc.valor))} €</span>
                                    <button
                                      onClick={() => openEditIncidencia(venda, inc)}
                                      className="p-1 text-blue-500 hover:bg-blue-100 dark:hover:bg-blue-900/30 rounded"
                                      title="Editar"
                                    >
                                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                      </svg>
                                    </button>
                                    <button
                                      onClick={() => handleDeleteIncidencia(inc.id)}
                                      className="p-1 text-red-500 hover:bg-red-100 dark:hover:bg-red-900/30 rounded"
                                      title="Eliminar"
                                    >
                                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                      </svg>
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                )
              })}
            </tbody>
            {vendas.length > 0 && (
              <tfoot className="bg-gradient-to-r from-primary/5 to-primary/10 border-t-2 border-primary/20">
                <tr>
                  <td className="px-4 lg:px-6 py-4 font-bold text-foreground uppercase text-sm">Totais</td>
                  <td className="px-4 py-4 text-muted-foreground text-sm font-medium">{vendas.length} vendas</td>
                  <td className="px-4 py-4 text-right text-foreground font-bold hidden lg:table-cell">
                    {formatCurrency(totalSemIVA)} €
                  </td>
                  <td className="px-4 py-4 text-right text-blue-700 dark:text-blue-400 font-bold hidden lg:table-cell">
                    {formatCurrency(totalIVA)} €
                  </td>
                  <td className="px-4 py-4 text-right font-bold text-primary text-lg">
                    {formatCurrency(totalComIVA)} €
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {vendas.length === 0 && (
          <div className="text-center py-16">
            <svg className="w-16 h-16 mx-auto text-gray-300 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            <p className="text-muted-foreground text-lg font-medium">Nenhuma venda em {meses[mes]} {ano}</p>
            <p className="text-gray-400 mt-1">Clique em &quot;Adicionar Venda&quot; para comecar</p>
          </div>
        )}
      </div>

      {/* Sales Cards - Mobile */}
      <div className="md:hidden space-y-3">
        {vendas.map((venda) => {
          const vendaTotal = Number(venda.total)
          const netTotal = calcularTotalLiquido(venda)
          const { semIVA, comIVA } = calcularIVA(netTotal)
          const vendaTotalComIVA = calcularIVA(vendaTotal).comIVA
          const hasItems = venda.itens && venda.itens.length > 0
          const hasDevolucoes = venda.devolucoes && venda.devolucoes.length > 0
          const hasItemsForReturn = hasItems && venda.itens!.some(item => {
            const devolvido = (item.devolucoes || []).reduce((sum, d) => sum + Number(d.quantidade), 0)
            return Number(item.quantidade) > devolvido
          })
          const isExpanded = expandedDevolucoes === venda.id

          return (
            <div
              key={venda.id}
              className={`bg-card rounded-2xl shadow-sm border overflow-hidden ${hasDevolucoes ? "border-orange-300 dark:border-orange-700" : "border-border"}`}
            >
              {/* Card Header - Cliente */}
              <div
                className="p-4 cursor-pointer active:bg-muted/30 transition"
                onClick={() => openEditSale(venda)}
              >
                <div className="flex justify-between items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <h3 className="font-bold text-foreground text-base leading-tight">
                      {venda.cliente.nome}
                    </h3>
                    {venda.cliente.codigo && (
                      <p className="text-sm text-muted-foreground">Cod: {venda.cliente.codigo}</p>
                    )}
                    <CobrancaDaVenda venda={venda} />
                  </div>
                  <div className="text-right flex-shrink-0">
                    {hasDevolucoes ? (
                      <>
                        <p className="text-sm text-muted-foreground line-through">{formatCurrency(vendaTotalComIVA)} €</p>
                        <p className="text-xl font-bold text-primary">{formatCurrency(comIVA)} €</p>
                      </>
                    ) : (
                      <p className="text-xl font-bold text-primary">{formatCurrency(comIVA)} €</p>
                    )}
                    <p className="text-xs text-muted-foreground">c/IVA</p>
                  </div>
                </div>

                {/* Tags - Objetivo Vario & Campanhas */}
                {(venda.objetivoVario || (venda.campanhas && venda.campanhas.length > 0) || hasDevolucoes || venda.tipoDocumento === "CONSUMO_INTERNO") && (
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {venda.tipoDocumento === "CONSUMO_INTERNO" && (
                      <span className="px-2.5 py-1 text-xs font-bold bg-orange-500/10 text-orange-600 dark:text-orange-400 rounded-lg">
                        C.I.
                      </span>
                    )}
                    {hasDevolucoes && (
                      <span className="px-2.5 py-1 text-xs font-semibold bg-orange-100 text-orange-700 dark:bg-orange-900/50 dark:text-orange-300 rounded-lg">
                        {venda.devolucoes!.length} devolucao
                      </span>
                    )}
                    {venda.objetivoVario && (
                      <span className="px-2.5 py-1 text-xs font-semibold bg-purple-100 text-purple-700 dark:bg-purple-800 dark:text-purple-100 rounded-lg">
                        {venda.objetivoVario.titulo}
                        {venda.objetivoVarioValor && (
                          <span className="ml-1">{formatCurrency(venda.objetivoVarioValor)} €</span>
                        )}
                      </span>
                    )}
                    {venda.campanhas?.map((cv) => (
                      <span key={cv.id} className="px-2.5 py-1 text-xs font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300 rounded-lg">
                        {cv.campanha.titulo}
                        {cv.quantidade > 1 && <span className="ml-1">x{cv.quantidade}</span>}
                      </span>
                    ))}
                  </div>
                )}

                {/* Products List */}
                {hasItems && (
                  <div className="mt-3 pt-3 border-t border-border space-y-1.5">
                    {venda.itens!.slice(0, 3).map((item, idx) => (
                      <div key={idx} className="flex justify-between items-center text-sm">
                        <span className="text-foreground">{item.produto.nome}</span>
                        <span className="text-muted-foreground font-medium">
                          {Number(item.quantidade)}x {formatCurrency(Number(item.precoUnit))} €
                        </span>
                      </div>
                    ))}
                    {venda.itens!.length > 3 && (
                      <p className="text-sm text-primary font-medium">+{venda.itens!.length - 3} mais produtos</p>
                    )}
                  </div>
                )}

                {/* Sem IVA info */}
                <div className="mt-3 pt-3 border-t border-border flex justify-between text-sm">
                  <span className="text-muted-foreground">Total s/IVA</span>
                  <span className="font-semibold text-foreground">{formatCurrency(semIVA)} €</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex border-t border-border divide-x divide-border" onClick={(e) => e.stopPropagation()}>
                <button
                  onClick={() => openEditSale(venda)}
                  className="flex-1 flex items-center justify-center gap-2 py-3 text-sm font-medium text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                  Editar
                </button>
                {hasItemsForReturn && (
                  <button
                    onClick={() => openDevolucaoForm(venda)}
                    className="flex-1 flex items-center justify-center gap-2 py-3 text-sm font-medium text-orange-600 hover:bg-orange-50 dark:hover:bg-orange-900/20 transition"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 15v-1a4 4 0 00-4-4H8m0 0l3 3m-3-3l3-3m9 14V5a2 2 0 00-2-2H6a2 2 0 00-2 2v16l4-2 4 2 4-2 4 2z" />
                    </svg>
                    Devolver
                  </button>
                )}
                <button
                  onClick={() => openIncidenciaForm(venda)}
                  className="flex-1 flex items-center justify-center gap-2 py-3 text-sm font-medium text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  Inc.
                </button>
                {hasDevolucoes && (
                  <button
                    onClick={() => setExpandedDevolucoes(isExpanded ? null : venda.id)}
                    className={`flex-1 flex items-center justify-center gap-2 py-3 text-sm font-medium transition ${isExpanded ? "bg-orange-100 text-orange-700 dark:bg-orange-900/30" : "text-orange-600 hover:bg-orange-50 dark:hover:bg-orange-900/20"}`}
                  >
                    <svg className={`w-4 h-4 transition-transform ${isExpanded ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                    Dev.
                  </button>
                )}
                <button
                  onClick={() => handleDelete(venda.id)}
                  className="flex-1 flex items-center justify-center gap-2 py-3 text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              </div>

              {/* Expanded Devolucoes */}
              {isExpanded && hasDevolucoes && (
                <div className="p-4 bg-orange-50/50 dark:bg-orange-900/10 border-t border-orange-200 dark:border-orange-800" onClick={(e) => e.stopPropagation()}>
                  <DevolucaoList
                    devolucoes={venda.devolucoes as DevolucaoWithRelations[]}
                    vendaTotal={vendaTotal}
                    onStatusChange={handleDevolucaoStatusChange}
                    onDelete={handleDevolucaoDelete}
                  />
                </div>
              )}

              {/* Incidencias Display */}
              {venda.incidencias && venda.incidencias.length > 0 && (
                <div className="p-4 bg-purple-50/50 dark:bg-purple-900/10 border-t border-purple-200 dark:border-purple-800">
                  <h4 className="text-sm font-semibold text-purple-700 dark:text-purple-300 mb-3 flex items-center gap-2">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Incidências ({venda.incidencias.length})
                  </h4>
                  <div className="space-y-2">
                    {venda.incidencias.map(inc => (
                      <div key={inc.id} className="flex items-center justify-between bg-white dark:bg-gray-800 rounded-lg p-3 shadow-sm">
                        <div className="flex-1">
                          <p className="font-medium text-gray-800 dark:text-gray-200">{inc.motivo}</p>
                          {inc.notas && <p className="text-sm text-gray-500">{inc.notas}</p>}
                          <p className="text-xs text-gray-400">{new Date(inc.dataRegisto).toLocaleDateString("pt-PT")}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-purple-600 dark:text-purple-400">-{formatCurrency(Number(inc.valor))} €</span>
                          <button
                            onClick={() => openEditIncidencia(venda, inc)}
                            className="p-1 text-blue-500 hover:bg-blue-100 dark:hover:bg-blue-900/30 rounded"
                            title="Editar"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                          </button>
                          <button
                            onClick={() => handleDeleteIncidencia(inc.id)}
                            className="p-1 text-red-500 hover:bg-red-100 dark:hover:bg-red-900/30 rounded"
                            title="Eliminar"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )
        })}

        {vendas.length === 0 && (
          <div className="text-center py-16 bg-card rounded-2xl border border-border">
            <svg className="w-16 h-16 mx-auto text-muted-foreground/30 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            <p className="text-foreground text-lg font-semibold">Nenhuma venda</p>
            <p className="text-muted-foreground mt-1">{meses[mes]} {ano}</p>
            <button
              onClick={openNewSale}
              className="mt-4 bg-primary text-white px-6 py-3 rounded-xl font-semibold hover:bg-primary-hover transition inline-flex items-center gap-2"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Adicionar Venda
            </button>
          </div>
        )}
      </div>

      {/* Sale Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-start justify-center p-4 overflow-y-auto">
          <div className="bg-card rounded-2xl shadow-2xl w-full max-w-3xl my-8">
            {/* Modal Header */}
            <div className="sticky top-0 bg-card border-b border-border px-6 py-4 rounded-t-2xl flex items-center justify-between z-10">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-primary/10 rounded-xl">
                  <svg className="w-6 h-6 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                </div>
                <div>
                  <h2 className="text-xl font-bold text-foreground">{editingId ? "Editar Venda" : "Nova Venda"}</h2>
                  <p className="text-sm text-muted-foreground">{meses[formMes]} {formAno}</p>
                </div>
              </div>
              <button
                onClick={closeModal}
                className="p-2 text-muted-foreground hover:bg-secondary rounded-lg transition"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSubmit} className="p-6 space-y-6">
              {/* Client Selection - Most Important */}
              <div className="bg-secondary/50 rounded-xl p-4 border border-border">
                <label className="block text-sm font-bold text-foreground mb-2">
                  Cliente *
                </label>
                <div className="relative" ref={clienteDropdownRef}>
                  <div className="relative">
                    <input
                      type="text"
                      value={selectedClienteId ? clientes.find(c => c.id === selectedClienteId)?.nome || clienteSearch : clienteSearch}
                      onChange={(e) => {
                        setClienteSearch(e.target.value)
                        setSelectedClienteId("")
                        setShowClienteDropdown(true)
                      }}
                      onFocus={() => setShowClienteDropdown(true)}
                      placeholder="Pesquisar cliente por nome ou código..."
                      className="w-full px-4 py-3 border-2 border-border rounded-xl focus:ring-2 focus:ring-primary focus:border-primary outline-none text-foreground font-medium bg-card text-lg pr-10"
                    />
                    <svg className="w-5 h-5 absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                  </div>
                  {showClienteDropdown && (
                    <div className="absolute z-50 w-full mt-1 bg-card border-2 border-border rounded-xl shadow-lg max-h-60 overflow-y-auto">
                      {filteredClientes.length === 0 ? (
                        <div className="px-4 py-3 text-muted-foreground text-sm">
                          Nenhum cliente encontrado
                        </div>
                      ) : (
                        filteredClientes.slice(0, 50).map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setSelectedClienteId(c.id)
                              setClienteSearch("")
                              setShowClienteDropdown(false)
                            }}
                            className={`w-full px-4 py-3 text-left hover:bg-secondary transition flex items-center justify-between ${
                              selectedClienteId === c.id ? "bg-primary/10" : ""
                            }`}
                          >
                            <span className="font-medium text-foreground">{c.nome}</span>
                            {c.codigo && <span className="text-sm text-muted-foreground">({c.codigo})</span>}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
                {/* Hidden required input for form validation */}
                <input type="hidden" required value={selectedClienteId} />

                {/* Credit balance display */}
                {selectedClienteId && (() => {
                  const selectedCliente = clientes.find(c => c.id === selectedClienteId)
                  const credito = Number(selectedCliente?.saldoCredito || 0)
                  if (credito <= 0) return null
                  return (
                    <div className="mt-3 flex items-center gap-2 bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-700 rounded-lg px-3 py-2">
                      <svg className="w-4 h-4 text-purple-600 dark:text-purple-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                      </svg>
                      <span className="text-sm font-semibold text-purple-700 dark:text-purple-300">
                        Crédito disponível: {formatCurrency(credito)} €
                      </span>
                    </div>
                  )
                })()}
              </div>

              {/* Sale Month/Year Selection */}
              <div className="flex flex-wrap gap-3 items-center bg-secondary/50 rounded-xl p-4 border border-border">
                <label className="text-sm font-bold text-foreground">
                  Mês da venda:
                </label>
                <select
                  value={formMes}
                  onChange={(e) => setFormMes(parseInt(e.target.value))}
                  className="px-3 py-2 border-2 border-border rounded-lg font-medium focus:ring-2 focus:ring-primary focus:border-primary outline-none bg-card text-foreground"
                >
                  {meses.slice(1).map((m, i) => (
                    <option key={i + 1} value={i + 1}>{m}</option>
                  ))}
                </select>
                <select
                  value={formAno}
                  onChange={(e) => setFormAno(parseInt(e.target.value))}
                  className="px-3 py-2 border-2 border-border rounded-lg font-medium focus:ring-2 focus:ring-primary focus:border-primary outline-none bg-card text-foreground"
                >
                  {Array.from({ length: new Date().getFullYear() - 2021 }, (_, i) => 2023 + i).map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
                {(formMes !== mes || formAno !== ano) && (
                  <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 rounded-lg border border-amber-200 dark:border-amber-700">
                    Diferente do mês atual ({meses[mes]})
                  </span>
                )}
              </div>

              {/* Document Type Selection */}
              <div className="flex gap-3 items-center bg-secondary/50 rounded-xl p-4 border border-border">
                <label className="text-sm font-bold text-foreground">
                  Tipo:
                </label>
                <button
                  type="button"
                  onClick={() => setTipoDocumento("FATURA")}
                  className={`px-4 py-2 rounded-lg font-medium transition ${
                    tipoDocumento === "FATURA"
                      ? "bg-primary text-white"
                      : "bg-card border-2 border-border text-foreground hover:border-primary"
                  }`}
                >
                  Fatura
                </button>
                <button
                  type="button"
                  onClick={() => setTipoDocumento("CONSUMO_INTERNO")}
                  className={`px-4 py-2 rounded-lg font-medium transition ${
                    tipoDocumento === "CONSUMO_INTERNO"
                      ? "bg-orange-500 text-white"
                      : "bg-card border-2 border-border text-foreground hover:border-orange-500"
                  }`}
                >
                  C.I. (Consumo Interno)
                </button>
              </div>

              {/* Sale Mode Selector */}
              <div>
                <h3 className="text-sm font-bold text-foreground uppercase tracking-wide mb-3">Modo de Venda</h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSaleModeChange('normal')}
                    className={`px-4 py-2 rounded-lg font-medium transition text-sm ${
                      saleMode === 'normal'
                        ? "bg-primary text-white"
                        : "bg-secondary text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    Produtos
                  </button>
                  {campanhasDoMes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleSaleModeChange('campanha')}
                      className={`px-4 py-2 rounded-lg font-medium transition text-sm ${
                        saleMode === 'campanha'
                          ? "bg-emerald-500 text-white"
                          : "bg-secondary text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      Campanha
                    </button>
                  )}
                  {objetivosVarios.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleSaleModeChange('varios')}
                      className={`px-4 py-2 rounded-lg font-medium transition text-sm ${
                        saleMode === 'varios'
                          ? "bg-purple-500 text-white"
                          : "bg-secondary text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      Varios
                    </button>
                  )}
                </div>
              </div>

              {/* Campanha Mode - Campaign Picker */}
              {saleMode === 'campanha' && (
                <div className="bg-gradient-to-r from-emerald-50 to-green-50 dark:from-emerald-900/20 dark:to-green-900/20 rounded-xl p-4 border border-emerald-200 dark:border-emerald-800">
                  <h3 className="text-sm font-bold text-foreground uppercase tracking-wide mb-3 flex items-center gap-2">
                    <svg className="w-5 h-5 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.488 9H15V3.512A9.025 9.025 0 0120.488 9z" />
                    </svg>
                    Selecionar Campanhas
                  </h3>
                  <div className="space-y-2">
                    {campanhasDoMes.map((c) => {
                      const selectedCampanha = selectedCampanhas.find(sc => sc.id === c.id)
                      const isSelected = !!selectedCampanha
                      return (
                        <div key={c.id} className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const newSelection = isSelected
                                ? selectedCampanhas.filter(sc => sc.id !== c.id)
                                : [...selectedCampanhas, { id: c.id, quantidade: 1 }]
                              handleCampanhaModeSelection(newSelection)
                            }}
                            className={`flex-1 px-4 py-3 rounded-xl text-sm font-semibold transition text-left flex items-center gap-2 ${
                              isSelected
                                ? "bg-emerald-500 text-white shadow-lg shadow-emerald-500/30"
                                : "bg-white dark:bg-card border-2 border-emerald-200 dark:border-emerald-700 text-foreground hover:border-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/30"
                            }`}
                          >
                            {isSelected ? (
                              <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                              </svg>
                            ) : (
                              <svg className="w-5 h-5 flex-shrink-0 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                              </svg>
                            )}
                            <span>{c.titulo}</span>
                            {c.produtos.length > 0 && (
                              <span className="text-xs opacity-75">({c.produtos.length} produtos)</span>
                            )}
                          </button>
                          {isSelected && (
                            <div className="flex items-center gap-2 bg-emerald-100 dark:bg-emerald-900/50 px-3 py-2 rounded-xl sm:w-auto w-fit">
                              <label className="text-sm font-medium text-emerald-700 dark:text-emerald-300 whitespace-nowrap">Qtd:</label>
                              <input
                                type="number"
                                min="1"
                                value={selectedCampanha!.quantidade}
                                onChange={(e) => {
                                  const newQtd = Math.max(1, parseInt(e.target.value) || 1)
                                  const newSelection = selectedCampanhas.map(sc =>
                                    sc.id === c.id ? { ...sc, quantidade: newQtd } : sc
                                  )
                                  handleCampanhaModeSelection(newSelection)
                                }}
                                className="w-16 px-2 py-1.5 border-2 border-emerald-300 dark:border-emerald-600 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none text-foreground font-bold bg-card text-center"
                              />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Varios Mode - Objetivo Vario Picker */}
              {saleMode === 'varios' && (
                <div className="bg-gradient-to-r from-purple-50 to-violet-50 dark:from-purple-900/20 dark:to-violet-900/20 rounded-xl p-4 border border-purple-200 dark:border-purple-800">
                  <h3 className="text-sm font-bold text-foreground uppercase tracking-wide mb-3 flex items-center gap-2">
                    <svg className="w-5 h-5 text-purple-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                    </svg>
                    Selecionar Objetivo Vario
                  </h3>
                  <select
                    value={selectedObjetivoVarioId}
                    onChange={(e) => handleVariosModeSelection(e.target.value)}
                    className="w-full px-4 py-3 border-2 border-purple-200 dark:border-purple-700 rounded-xl focus:ring-2 focus:ring-purple-500 focus:border-purple-500 outline-none text-foreground font-medium bg-card"
                  >
                    <option value="">Selecionar objetivo...</option>
                    {objetivosVarios.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.titulo} ({o.produtos.length} produtos)
                      </option>
                    ))}
                  </select>
                  {selectedObjetivoVarioId && (
                    <div className="mt-3 flex items-center gap-3 bg-purple-100 dark:bg-purple-900/50 p-3 rounded-xl">
                      <label className="text-sm font-semibold text-purple-700 dark:text-purple-300 whitespace-nowrap">Valor extra cobrança (€):</label>
                      <div className="relative flex-1">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={objetivoVarioValor}
                          onChange={(e) => setObjetivoVarioValor(e.target.value)}
                          placeholder="0.00 (opcional)"
                          className="w-full px-4 py-2.5 border-2 border-purple-300 dark:border-purple-600 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500 outline-none text-foreground font-bold bg-card"
                        />
                      </div>
                      {objetivoVarioValor && parseFloat(objetivoVarioValor) > 0 && (
                        <span className="text-sm font-bold text-purple-700 dark:text-purple-300 whitespace-nowrap">
                          + {formatCurrency(parseFloat(objetivoVarioValor))} na cobranca
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Products Section */}
              <div>
                {(saleMode === 'normal' || saleMode === 'varios') && (
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold text-foreground uppercase tracking-wide">Produtos</h3>
                  <div className="flex items-center gap-2 text-sm">
                    <button
                      type="button"
                      onClick={() => { setUseItems(true); if (formItems.length === 0) addItem(); }}
                      className={`px-3 py-1.5 rounded-lg font-medium transition ${useItems ? "bg-primary text-white" : "bg-secondary text-muted-foreground hover:bg-muted"}`}
                    >
                      Por produtos
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseItems(false)}
                      className={`px-3 py-1.5 rounded-lg font-medium transition ${!useItems ? "bg-primary text-white" : "bg-secondary text-muted-foreground hover:bg-muted"}`}
                    >
                      Valor manual
                    </button>
                  </div>
                </div>
                )}

                {saleMode !== 'normal' && formItems.length > 0 && (
                  <h3 className="text-sm font-bold text-foreground uppercase tracking-wide mb-3">
                    Itens da Venda ({formItems.length} produtos)
                  </h3>
                )}

                {useItems ? (
                  <div className="space-y-3">
                    {formItems.map((item, index) => {
                      const subtotal = (parseFloat(item.quantidade) || 0) * (parseFloat(item.precoUnit) || 0)
                      return (
                        <div key={index} className="bg-secondary/30 rounded-xl p-3 border border-border">
                          <div className="grid grid-cols-12 gap-2 items-center">
                            <div className="col-span-12 md:col-span-5">
                              <ProductPicker
                                products={produtosWithPrices}
                                selectedProductId={item.produtoId}
                                onSelect={(productId, price) => updateItem(index, "produtoId", productId, price)}
                                placeholder="Procurar produto..."
                                recentProductIds={recentProductIds}
                              />
                            </div>
                            <div className="col-span-4 md:col-span-2">
                              <label className="block text-xs text-muted-foreground mb-1 md:hidden">Qtd</label>
                              <input
                                type="number"
                                step="1"
                                min="1"
                                value={item.quantidade}
                                onChange={(e) => updateItem(index, "quantidade", e.target.value)}
                                className="w-full px-3 py-2 border-2 border-border rounded-lg text-sm text-center focus:ring-2 focus:ring-primary focus:border-primary outline-none bg-card"
                                placeholder="Qtd"
                              />
                            </div>
                            <div className="col-span-4 md:col-span-2">
                              <label className="block text-xs text-muted-foreground mb-1 md:hidden">Preco</label>
                              <div className="relative">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={item.precoUnit}
                                  onChange={(e) => updateItem(index, "precoUnit", e.target.value)}
                                  className="w-full px-3 py-2 border-2 border-border rounded-lg text-sm text-center focus:ring-2 focus:ring-primary focus:border-primary outline-none bg-card"
                                  placeholder="0.00"
                                />
                              </div>
                            </div>
                            <div className="col-span-3 md:col-span-2 text-right">
                              <label className="block text-xs text-muted-foreground mb-1 md:hidden">Subtotal</label>
                              <span className="text-sm font-bold text-primary">{formatCurrency(subtotal)} €</span>
                            </div>
                            <div className="col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() => removeItem(index)}
                                className="p-2 text-red-500 hover:bg-red-100 dark:hover:bg-red-900/30 rounded-lg transition"
                              >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                              </button>
                            </div>
                          </div>
                        </div>
                      )
                    })}

                    <button
                      type="button"
                      onClick={addItem}
                      className="w-full py-3 border-2 border-dashed border-border rounded-xl text-muted-foreground hover:border-primary hover:text-primary transition flex items-center justify-center gap-2 font-medium"
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                      </svg>
                      Adicionar produto
                    </button>

                    {/* Upsell Suggestions */}
                    {selectedClienteId && clientPurchaseHistory.neverPurchased.length > 0 && (
                      <div className="bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700 rounded-xl p-4">
                        <div className="flex items-center gap-2 mb-3">
                          <svg className="w-5 h-5 text-amber-600 dark:text-amber-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                          </svg>
                          <span className="text-sm font-bold text-amber-800 dark:text-amber-100">Sugestoes de Upsell</span>
                          <span className="text-xs text-amber-600 dark:text-amber-200">- Cliente nunca comprou:</span>
                        </div>
                        <div className="space-y-2">
                          {clientPurchaseHistory.neverPurchased.slice(0, 5).map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                setFormItems([...formItems, { produtoId: p.id, quantidade: "1", precoUnit: p.preco || "" }])
                              }}
                              className="w-full flex items-center justify-between gap-3 px-4 py-3 bg-amber-50 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-600 rounded-xl text-left hover:bg-amber-100 dark:hover:bg-amber-900/50 hover:border-amber-400 transition group"
                              title={p.nome}
                            >
                              <span className="text-sm font-medium text-amber-900 dark:text-amber-50 truncate">{p.nome}</span>
                              <span className="flex-shrink-0 px-3 py-1 bg-amber-200 dark:bg-amber-700 text-amber-800 dark:text-amber-50 rounded-lg text-xs font-bold group-hover:bg-amber-300 dark:group-hover:bg-amber-600 transition">
                                + Adicionar
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-foreground mb-2">Valor 1 (sem IVA)</label>
                      <div className="relative">
                        <input
                          type="number"
                          step="0.01"
                          value={valor1}
                          onChange={(e) => setValor1(e.target.value)}
                          className="w-full px-4 py-3 border-2 border-border rounded-xl focus:ring-2 focus:ring-primary focus:border-primary outline-none text-foreground font-medium pr-12"
                          placeholder="0.00"
                        />
                        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground font-medium">€</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Total Display */}
                <div className="mt-4 flex justify-end">
                  <div className="bg-primary/10 rounded-xl px-6 py-3 text-right">
                    <span className="text-sm text-muted-foreground">Total (sem IVA): </span>
                    <span className="text-2xl font-bold text-primary">{formatCurrency(currentTotal)} €</span>
                  </div>
                </div>
              </div>

              {/* Campanhas Section - only show in normal mode */}
              {saleMode === 'normal' && campanhasDoMes.length > 0 && (
                <div className="bg-gradient-to-r from-emerald-50 to-green-50 dark:from-emerald-900/20 dark:to-green-900/20 rounded-xl p-4 border border-emerald-200 dark:border-emerald-800">
                  <h3 className="text-sm font-bold text-foreground uppercase tracking-wide mb-3 flex items-center gap-2">
                    <svg className="w-5 h-5 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.488 9H15V3.512A9.025 9.025 0 0120.488 9z" />
                    </svg>
                    Campanhas
                    <span className="text-xs font-normal text-emerald-600 dark:text-emerald-400">(adiciona ao total da venda)</span>
                  </h3>
                  <div className="space-y-2">
                    {campanhasDoMes.map((c) => {
                      const selectedCampanha = selectedCampanhas.find(sc => sc.id === c.id)
                      const isSelected = !!selectedCampanha
                      return (
                        <div key={c.id} className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (isSelected) {
                                setSelectedCampanhas(selectedCampanhas.filter(sc => sc.id !== c.id))
                              } else {
                                setSelectedCampanhas([...selectedCampanhas, { id: c.id, quantidade: 1 }])
                              }
                            }}
                            className={`flex-1 px-4 py-3 rounded-xl text-sm font-semibold transition text-left flex items-center gap-2 ${
                              isSelected
                                ? "bg-emerald-500 text-white shadow-lg shadow-emerald-500/30"
                                : "bg-white dark:bg-card border-2 border-emerald-200 dark:border-emerald-700 text-foreground hover:border-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/30"
                            }`}
                          >
                            {isSelected ? (
                              <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                              </svg>
                            ) : (
                              <svg className="w-5 h-5 flex-shrink-0 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                              </svg>
                            )}
                            {c.titulo}
                          </button>
                          {isSelected && (
                            <div className="flex items-center gap-2 bg-emerald-100 dark:bg-emerald-900/50 px-3 py-2 rounded-xl sm:w-auto w-fit">
                              <label className="text-sm font-medium text-emerald-700 dark:text-emerald-300 whitespace-nowrap">Qtd:</label>
                              <input
                                type="number"
                                min="1"
                                value={selectedCampanha.quantidade}
                                onChange={(e) => {
                                  const newQtd = Math.max(1, parseInt(e.target.value) || 1)
                                  setSelectedCampanhas(selectedCampanhas.map(sc =>
                                    sc.id === c.id ? { ...sc, quantidade: newQtd } : sc
                                  ))
                                }}
                                className="w-16 px-2 py-1.5 border-2 border-emerald-300 dark:border-emerald-600 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none text-foreground font-bold bg-card text-center"
                              />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Objetivos Varios Section - only show in normal mode */}
              {saleMode === 'normal' && objetivosVarios.length > 0 && (
                <div className="bg-gradient-to-r from-purple-50 to-violet-50 dark:from-purple-900/20 dark:to-violet-900/20 rounded-xl p-4 border border-purple-200 dark:border-purple-800">
                  <h3 className="text-sm font-bold text-foreground uppercase tracking-wide mb-3 flex items-center gap-2">
                    <svg className="w-5 h-5 text-purple-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                    </svg>
                    Objetivos Varios
                  </h3>
                  <p className="text-xs text-purple-600 dark:text-purple-400 mb-3 flex items-center gap-1">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    O valor vai para a cobrança, NÃO para o total da venda
                  </p>
                  <div className="flex flex-col gap-3">
                    <select
                      value={selectedObjetivoVarioId}
                      onChange={(e) => {
                        setSelectedObjetivoVarioId(e.target.value)
                        if (!e.target.value) setObjetivoVarioValor("")
                      }}
                      className="w-full px-4 py-3 border-2 border-purple-200 dark:border-purple-700 rounded-xl focus:ring-2 focus:ring-purple-500 focus:border-purple-500 outline-none text-foreground font-medium bg-card"
                    >
                      <option value="">Selecionar objetivo...</option>
                      {objetivosVarios.map((o) => (
                        <option key={o.id} value={o.id}>{o.titulo}</option>
                      ))}
                    </select>
                    {selectedObjetivoVarioId && (
                      <div className="flex items-center gap-3 bg-purple-100 dark:bg-purple-900/50 p-3 rounded-xl">
                        <label className="text-sm font-semibold text-purple-700 dark:text-purple-300 whitespace-nowrap">Valor (€):</label>
                        <div className="relative flex-1">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={objetivoVarioValor}
                            onChange={(e) => setObjetivoVarioValor(e.target.value)}
                            placeholder="0.00"
                            className="w-full px-4 py-2.5 border-2 border-purple-300 dark:border-purple-600 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500 outline-none text-foreground font-bold bg-card"
                          />
                        </div>
                        {objetivoVarioValor && parseFloat(objetivoVarioValor) > 0 && (
                          <span className="text-sm font-bold text-purple-700 dark:text-purple-300 whitespace-nowrap">
                            + {formatCurrency(parseFloat(objetivoVarioValor))} na cobranca
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Other Optional Sections */}
              <div className="space-y-4">

                {/* Notas */}
                <div>
                  <label className="block text-sm font-bold text-foreground uppercase tracking-wide mb-2">Notas</label>
                  <input
                    type="text"
                    value={notas}
                    onChange={(e) => setNotas(e.target.value)}
                    className="w-full px-4 py-3 border-2 border-border rounded-xl focus:ring-2 focus:ring-primary focus:border-primary outline-none text-foreground font-medium"
                    placeholder="Notas adicionais (opcional)"
                  />
                </div>

                {/* Cobranca Section */}
                <div className="border-t border-border pt-4">
                  <h3 className="text-sm font-bold text-foreground uppercase tracking-wide mb-3 flex items-center gap-2">
                    <svg className="w-5 h-5 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                    </svg>
                    Cobrança
                  </h3>

                  {/* Show existing cobranca when editing */}
                  {editingId && vendas.find(v => v.id === editingId)?.cobranca ? (
                    <div className="space-y-4">
                      <div className="bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-700 rounded-xl p-4">
                        <div className="flex items-center justify-between mb-3">
                          <div>
                            <p className="text-sm font-medium text-blue-800 dark:text-blue-100">
                              Cobrança existente
                            </p>
                            <p className="text-lg font-bold text-blue-900 dark:text-blue-50">
                              {formatCurrency(Number(vendas.find(v => v.id === editingId)?.cobranca?.valor || 0))} €
                            </p>
                            {Number(vendas.find(v => v.id === editingId)?.cobranca?.creditoAplicado || 0) > 0 && (
                              <p className="text-sm text-purple-600 dark:text-purple-400 font-medium">
                                Crédito aplicado: {formatCurrency(Number(vendas.find(v => v.id === editingId)?.cobranca?.creditoAplicado || 0))} €
                              </p>
                            )}
                            {Number(vendas.find(v => v.id === editingId)?.cobranca?.valorPago || 0) > 0 && !vendas.find(v => v.id === editingId)?.cobranca?.pago && (
                              <p className="text-sm text-blue-600 dark:text-blue-300">
                                Pago: {formatCurrency(Number(vendas.find(v => v.id === editingId)?.cobranca?.valorPago || 0))} € | Em falta: {formatCurrency(Number(vendas.find(v => v.id === editingId)?.cobranca?.valor || 0) - Number(vendas.find(v => v.id === editingId)?.cobranca?.valorPago || 0))} €
                              </p>
                            )}
                          </div>
                          <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                            vendas.find(v => v.id === editingId)?.cobranca?.pago
                              ? "bg-green-100 text-green-800 dark:bg-green-800 dark:text-green-50"
                              : "bg-orange-100 text-orange-800 dark:bg-orange-800 dark:text-orange-50"
                          }`}>
                            {vendas.find(v => v.id === editingId)?.cobranca?.pago ? "Paga" : vendas.find(v => v.id === editingId)?.cobranca?.estado === "PARCIAL" ? "Parcial" : "Pendente"}
                          </span>
                        </div>

                        {/* Apply credit button */}
                        {Number(clientes.find(c => c.id === selectedClienteId)?.saldoCredito || 0) > 0 && !vendas.find(v => v.id === editingId)?.cobranca?.pago && (Number(vendas.find(v => v.id === editingId)?.cobranca?.valor || 0) - Number(vendas.find(v => v.id === editingId)?.cobranca?.valorPago || 0)) > 0 && (
                          <div className="pt-3 border-t border-blue-200 dark:border-blue-600 mb-3">
                            <button
                              type="button"
                              onClick={async () => {
                                const currentCobranca = vendas.find(v => v.id === editingId)?.cobranca
                                const cValor = Number(currentCobranca?.valor || 0)
                                const cValorPago = Number(currentCobranca?.valorPago || 0)
                                const cRestante = cValor - cValorPago
                                const cClienteCredito = Number(clientes.find(c => c.id === selectedClienteId)?.saldoCredito || 0)
                                const maxCredit = Math.min(cClienteCredito, cRestante)
                                const creditResult = await Swal.fire({
                                  title: "",
                                  html: `
                                    <div style="text-align: left; padding: 0;">
                                      <div style="text-align: center; margin-bottom: 20px;">
                                        <div style="width: 64px; height: 64px; background: linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 12px;">
                                          <svg width="32" height="32" fill="none" stroke="white" viewBox="0 0 24 24" style="stroke-width: 2.5;">
                                            <path stroke-linecap="round" stroke-linejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                                          </svg>
                                        </div>
                                        <h2 style="font-size: 1.25rem; font-weight: 700; color: #1f2937; margin: 0;">Aplicar Crédito</h2>
                                      </div>
                                      <div style="background: linear-gradient(135deg, #f5f3ff 0%, #ede9fe 100%); border-radius: 12px; padding: 16px; margin-bottom: 16px; border: 1px solid #c4b5fd;">
                                        <p style="font-size: 0.875rem; color: #5b21b6; margin: 0 0 4px 0; font-weight: 500;">Saldo de crédito disponível</p>
                                        <p style="font-size: 1.75rem; font-weight: 700; color: #7c3aed; margin: 0;">${formatCurrency(cClienteCredito)} €</p>
                                      </div>
                                      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px;">
                                        <div style="background: #fef3c7; border-radius: 10px; padding: 12px; border: 1px solid #fde68a;">
                                          <p style="font-size: 0.75rem; color: #92400e; margin: 0 0 2px 0; font-weight: 500;">Já pago</p>
                                          <p style="font-size: 1.25rem; font-weight: 700; color: #b45309; margin: 0;">${formatCurrency(cValorPago)} €</p>
                                        </div>
                                        <div style="background: #fef2f2; border-radius: 10px; padding: 12px; border: 1px solid #fecaca;">
                                          <p style="font-size: 0.75rem; color: #dc2626; margin: 0 0 2px 0; font-weight: 500;">Em falta</p>
                                          <p style="font-size: 1.25rem; font-weight: 700; color: #dc2626; margin: 0;">${formatCurrency(cRestante)} €</p>
                                        </div>
                                      </div>
                                      <div style="margin-bottom: 16px;">
                                        <label style="display: block; font-size: 0.875rem; font-weight: 600; color: #374151; margin-bottom: 8px;">
                                          Valor a aplicar do crédito
                                        </label>
                                        <div style="position: relative;">
                                          <input type="number" step="0.01" id="valorCredito" value="${maxCredit.toFixed(2)}" min="0.01" max="${maxCredit.toFixed(2)}"
                                            style="width: 100%; padding: 14px 40px 14px 16px; font-size: 1.125rem; font-weight: 600; border: 2px solid #e5e7eb; border-radius: 12px; outline: none; transition: border-color 0.2s; box-sizing: border-box;"
                                            onfocus="this.style.borderColor='#8b5cf6'" onblur="this.style.borderColor='#e5e7eb'">
                                          <span style="position: absolute; right: 16px; top: 50%; transform: translateY(-50%); font-size: 1.125rem; font-weight: 600; color: #6b7280;">€</span>
                                        </div>
                                      </div>
                                      <div style="background: #f0f9ff; border-radius: 8px; padding: 12px; display: flex; align-items: flex-start; gap: 10px;">
                                        <svg width="20" height="20" fill="none" stroke="#0284c7" viewBox="0 0 24 24" style="flex-shrink: 0; margin-top: 1px;">
                                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                                        </svg>
                                        <p style="font-size: 0.8125rem; color: #0369a1; margin: 0; line-height: 1.4;">
                                          O valor será <strong>deduzido do saldo de crédito</strong> do cliente e aplicado a esta cobrança.
                                        </p>
                                      </div>
                                    </div>
                                  `,
                                  showCancelButton: true,
                                  confirmButtonColor: "#8b5cf6",
                                  cancelButtonColor: "#6b7280",
                                  confirmButtonText: "Aplicar Crédito",
                                  cancelButtonText: "Cancelar",
                                  width: '400px',
                                  padding: '24px',
                                  preConfirm: () => {
                                    const valorInput = document.getElementById("valorCredito") as HTMLInputElement
                                    const valor = parseFloat(valorInput.value)
                                    if (!valorInput.value || valor <= 0) {
                                      Swal.showValidationMessage("Por favor insira um valor valido")
                                      return false
                                    }
                                    if (valor > cClienteCredito) {
                                      Swal.showValidationMessage("Valor superior ao crédito disponível")
                                      return false
                                    }
                                    if (valor > cRestante) {
                                      Swal.showValidationMessage("Valor superior ao valor em falta")
                                      return false
                                    }
                                    return { valorCredito: valor }
                                  }
                                })

                                if (!creditResult.isConfirmed || !creditResult.value) return

                                try {
                                  const res = await fetch('/api/credito/aplicar', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      clienteId: selectedClienteId,
                                      cobrancaId: currentCobranca!.id,
                                      valorAplicar: creditResult.value.valorCredito
                                    })
                                  })

                                  if (res.ok) {
                                    const result = await res.json()
                                    Swal.fire({
                                      icon: "success",
                                      title: "Crédito Aplicado",
                                      html: `
                                        <p>Foram aplicados <strong>${formatCurrency(result.valorAplicado)} €</strong> de crédito.</p>
                                        <p style="color: #6b7280; font-size: 0.875rem; margin-top: 8px;">Saldo restante: ${formatCurrency(result.saldoRestante)} €</p>
                                      `,
                                      confirmButtonColor: "#8b5cf6",
                                      timer: 3000
                                    })
                                    closeModal()
                                    router.refresh()
                                  } else {
                                    const error = await res.json()
                                    Swal.fire({ icon: "error", title: "Erro", text: error.error || "Erro ao aplicar crédito", confirmButtonColor: "#b8860b" })
                                  }
                                } catch {
                                  Swal.fire({ icon: "error", title: "Erro", text: "Erro ao aplicar crédito", confirmButtonColor: "#b8860b" })
                                }
                              }}
                              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-purple-600 hover:bg-purple-700 text-white text-sm font-semibold rounded-xl transition"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                              </svg>
                              Aplicar Crédito ({formatCurrency(Number(clientes.find(c => c.id === selectedClienteId)?.saldoCredito || 0))} € disponível)
                            </button>
                          </div>
                        )}

                        {/* Fatura number - always visible */}
                        <div className="pt-3 border-t border-blue-200 dark:border-blue-600">
                          <label className="block text-sm font-medium text-blue-800 dark:text-blue-100 mb-2">Número da Fatura</label>
                          <input
                            type="text"
                            value={cobrancaFatura}
                            onChange={(e) => setCobrancaFatura(e.target.value)}
                            className="w-full px-4 py-3 border-2 border-blue-200 dark:border-blue-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-foreground font-medium bg-card"
                            placeholder="Ex: FT 2024/001"
                          />
                        </div>
                      </div>

                      <Link
                        href="/cobrancas"
                        className="inline-flex items-center gap-1 text-sm text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Ver detalhes completos da cobrança
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                      </Link>
                    </div>
                  ) : editingId ? (
                    /* Show option to create cobranca when editing and no cobranca exists */
                    <div className="space-y-4">
                      <div className="bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700 rounded-xl p-4">
                        <div className="flex items-start gap-3">
                          <svg className="w-5 h-5 text-amber-600 dark:text-amber-300 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                          </svg>
                          <div className="flex-1">
                            <p className="text-sm font-medium text-amber-800 dark:text-amber-100">
                              Esta venda não tem cobrança associada
                            </p>
                          </div>
                        </div>
                      </div>

                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={criarCobranca}
                          onChange={(e) => setCriarCobranca(e.target.checked)}
                          className="w-5 h-5 text-primary rounded border-border focus:ring-primary"
                        />
                        <span className="text-sm font-medium text-foreground">Criar cobrança agora</span>
                      </label>

                      {criarCobranca && (
                        <div className="grid grid-cols-2 gap-4 p-4 bg-secondary/50 rounded-xl">
                          <div className="col-span-2">
                            <label className="block text-sm font-medium text-foreground mb-2">Número da Fatura</label>
                            <input
                              type="text"
                              value={cobrancaFatura}
                              onChange={(e) => setCobrancaFatura(e.target.value)}
                              className="w-full px-4 py-3 border-2 border-border rounded-xl focus:ring-2 focus:ring-primary focus:border-primary outline-none text-foreground font-medium bg-card"
                              placeholder="Ex: FT 2024/001 (opcional)"
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-foreground mb-2">Parcelas</label>
                            <select
                              value={cobrancaParcelas}
                              onChange={(e) => setCobrancaParcelas(e.target.value)}
                              className="w-full px-4 py-3 border-2 border-border rounded-xl focus:ring-2 focus:ring-primary focus:border-primary outline-none text-foreground font-medium bg-card"
                            >
                              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(n => (
                                <option key={n} value={n}>{n}x</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-foreground mb-2">Data Emissão</label>
                            <input
                              type="date"
                              value={cobrancaDataEmissao}
                              onChange={(e) => setCobrancaDataEmissao(e.target.value)}
                              className="w-full px-4 py-3 border-2 border-border rounded-xl focus:ring-2 focus:ring-primary focus:border-primary outline-none text-foreground font-medium bg-card"
                            />
                          </div>
                          {/* Show objetivo vário value will be included */}
                          {selectedObjetivoVarioId && objetivoVarioValor && parseFloat(objetivoVarioValor) > 0 && (
                            <div className="col-span-2 bg-purple-50 dark:bg-purple-950/60 border border-purple-200 dark:border-purple-600 rounded-lg p-3">
                              <p className="text-sm text-purple-700 dark:text-purple-100">
                                <span className="font-medium">Nota:</span> O valor do objetivo vário ({formatCurrency(parseFloat(objetivoVarioValor))} €) será incluído na cobrança
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    /* New sale - option to create cobranca */
                    <>
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={criarCobranca}
                          onChange={(e) => setCriarCobranca(e.target.checked)}
                          className="w-5 h-5 text-primary rounded border-border focus:ring-primary"
                        />
                        <span className="text-sm font-medium text-foreground">Criar cobrança para esta venda</span>
                      </label>

                      {criarCobranca && (
                        <div className="mt-4 grid grid-cols-2 gap-4 p-4 bg-secondary/50 rounded-xl">
                          <div className="col-span-2">
                            <label className="block text-sm font-medium text-foreground mb-2">Número da Fatura</label>
                            <input
                              type="text"
                              value={cobrancaFatura}
                              onChange={(e) => setCobrancaFatura(e.target.value)}
                              className="w-full px-4 py-3 border-2 border-border rounded-xl focus:ring-2 focus:ring-primary focus:border-primary outline-none text-foreground font-medium bg-card"
                              placeholder="Ex: FT 2024/001 (opcional)"
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-foreground mb-2">Parcelas</label>
                            <select
                              value={cobrancaParcelas}
                              onChange={(e) => setCobrancaParcelas(e.target.value)}
                              className="w-full px-4 py-3 border-2 border-border rounded-xl focus:ring-2 focus:ring-primary focus:border-primary outline-none text-foreground font-medium bg-card"
                            >
                              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(n => (
                                <option key={n} value={n}>{n}x</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-foreground mb-2">Data Emissão</label>
                            <input
                              type="date"
                              value={cobrancaDataEmissao}
                              onChange={(e) => setCobrancaDataEmissao(e.target.value)}
                              className="w-full px-4 py-3 border-2 border-border rounded-xl focus:ring-2 focus:ring-primary focus:border-primary outline-none text-foreground font-medium bg-card"
                            />
                          </div>
                          {/* Show objetivo vário value will be included */}
                          {selectedObjetivoVarioId && objetivoVarioValor && parseFloat(objetivoVarioValor) > 0 && (
                            <div className="col-span-2 bg-purple-50 dark:bg-purple-950/60 border border-purple-200 dark:border-purple-600 rounded-lg p-3">
                              <p className="text-sm text-purple-700 dark:text-purple-100">
                                <span className="font-medium">Nota:</span> O valor do objetivo vário ({formatCurrency(parseFloat(objetivoVarioValor))} €) será incluído na cobrança
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Modal Footer */}
              <div className="flex gap-3 pt-4 border-t border-border">
                <button
                  type="button"
                  onClick={closeModal}
                  className="flex-1 px-6 py-3 border-2 border-border rounded-xl font-bold text-foreground hover:bg-secondary transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={loading || !selectedClienteId || (currentTotal <= 0 && !selectedObjetivoVarioId)}
                  className="flex-1 bg-primary text-white px-6 py-3 rounded-xl font-bold hover:bg-primary-hover transition disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {loading ? (
                    <>
                      <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                      A guardar...
                    </>
                  ) : (
                    <>
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                      {editingId ? "Atualizar" : "Criar Venda"}
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Devolucao Form Modal */}
      {showDevolucaoForm && selectedVendaForDevolucao && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-card rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <DevolucaoForm
              vendaId={selectedVendaForDevolucao.id}
              clienteNome={selectedVendaForDevolucao.cliente.nome}
              itensVenda={prepareItensParaDevolucao(selectedVendaForDevolucao)}
              produtos={produtos.map(p => ({ id: p.id, nome: p.nome, codigo: p.codigo, ativo: true }))}
              onSuccess={handleDevolucaoSuccess}
              onCancel={closeDevolucaoForm}
            />
          </div>
        </div>
      )}

      {/* Incidencia (Nota de Crédito) Form Modal */}
      {showIncidenciaForm && selectedVendaForIncidencia && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-card rounded-xl shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto">
            <div className="p-4 border-b border-border flex items-center justify-between sticky top-0 bg-card z-10">
              <div>
                <h2 className="text-lg font-bold text-foreground">{editingIncidenciaId ? "Editar Nota de Crédito" : "Nova Nota de Crédito"}</h2>
                <p className="text-sm text-muted-foreground">{selectedVendaForIncidencia.cliente.nome}</p>
              </div>
              <button
                onClick={closeIncidenciaForm}
                className="p-2 text-muted-foreground hover:bg-secondary rounded-lg transition"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <form onSubmit={handleIncidenciaSubmit} className="p-4 space-y-4">
              {/* Cobranca Info Section */}
              {selectedVendaForIncidencia.cobranca && (
                <div className="p-3 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-lg">
                  <div className="flex items-center gap-2 mb-2">
                    <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    <span className="text-sm font-medium text-blue-800 dark:text-blue-200">Cobrança Associada</span>
                  </div>
                  <div className="text-sm text-blue-700 dark:text-blue-300 space-y-1">
                    <p>Valor: <span className="font-semibold">{formatCurrency(selectedVendaForIncidencia.cobranca.valor)}</span></p>
                    <p>Estado: <span className={`inline-flex px-2 py-0.5 rounded text-xs font-medium ${
                      selectedVendaForIncidencia.cobranca.pago
                        ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300"
                    }`}>
                      {selectedVendaForIncidencia.cobranca.pago ? "Pago" : "Pendente"}
                    </span></p>
                  </div>
                </div>
              )}

              {/* Client Credit Balance */}
              {selectedVendaForIncidencia.cliente.saldoCredito !== undefined && selectedVendaForIncidencia.cliente.saldoCredito !== null && Number(selectedVendaForIncidencia.cliente.saldoCredito) > 0 && (
                <div className="p-3 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 rounded-lg">
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span className="text-sm font-medium text-green-800 dark:text-green-200">
                      Saldo de Crédito Atual: <span className="font-bold">{formatCurrency(Number(selectedVendaForIncidencia.cliente.saldoCredito))}</span>
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-foreground mb-1">Valor (€) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={incidenciaValor}
                  onChange={(e) => setIncidenciaValor(e.target.value)}
                  className="w-full px-3 py-2 border border-input rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="0.00"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-foreground mb-1">Motivo *</label>
                <select
                  value={incidenciaMotivo}
                  onChange={(e) => setIncidenciaMotivo(e.target.value)}
                  className="w-full px-3 py-2 border border-input rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-primary"
                  required
                >
                  <option value="">Selecione um motivo...</option>
                  <option value="Produto danificado">Produto danificado</option>
                  <option value="Erro de faturacao">Erro de faturação</option>
                  <option value="Desconto comercial">Desconto comercial</option>
                  <option value="Quebra de preco">Quebra de preco</option>
                  <option value="Produto expirado">Produto expirado</option>
                  <option value="Produto fora de especificacao">Produto fora de especificacao</option>
                  <option value="Reclamacao de cliente">Reclamacao de cliente</option>
                  <option value="Acordo comercial">Acordo comercial</option>
                  <option value="Outro">Outro</option>
                </select>
                {incidenciaMotivo === "Outro" && (
                  <input
                    type="text"
                    className="w-full mt-2 px-3 py-2 border border-input rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-primary"
                    placeholder="Especifique o motivo..."
                    onChange={(e) => setIncidenciaMotivo(e.target.value)}
                  />
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-foreground mb-1">Notas (opcional)</label>
                <textarea
                  value={incidenciaNotas}
                  onChange={(e) => setIncidenciaNotas(e.target.value)}
                  className="w-full px-3 py-2 border border-input rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="Detalhes adicionais..."
                  rows={2}
                />
              </div>

              {/* Credit Options - only for new credit notes */}
              {!editingIncidenciaId && (
                <div className="space-y-3 pt-2 border-t border-border">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={incidenciaAplicarCredito}
                      onChange={(e) => setIncidenciaAplicarCredito(e.target.checked)}
                      className="w-4 h-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500"
                    />
                    <div>
                      <span className="text-sm font-medium text-foreground">Adicionar ao saldo de crédito</span>
                      <p className="text-xs text-muted-foreground">O valor será adicionado ao saldo do cliente para uso futuro</p>
                    </div>
                  </label>

                  {selectedVendaForIncidencia.cobranca && !selectedVendaForIncidencia.cobranca.pago && (
                    <label className="flex items-center gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={incidenciaAjustarCobranca}
                        onChange={(e) => setIncidenciaAjustarCobranca(e.target.checked)}
                        className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <div>
                        <span className="text-sm font-medium text-foreground">Ajustar valor da cobrança</span>
                        <p className="text-xs text-muted-foreground">O valor da cobrança será reduzido automaticamente</p>
                      </div>
                    </label>
                  )}
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeIncidenciaForm}
                  className="flex-1 px-4 py-2 border border-input rounded-lg hover:bg-secondary transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition font-medium"
                >
                  {editingIncidenciaId ? "Guardar Alterações" : "Registar Nota de Crédito"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]

/** Which cobrança this sale went to (invoice + issue month) and a warning when its value no longer matches the sale. */
function CobrancaDaVenda({ venda }: { venda: Venda }) {
  const c = venda.cobranca
  if (!c) return null
  const emissao = c.dataEmissao ? new Date(c.dataEmissao) : null
  const esperado = Math.round((Number(venda.total) + Number(venda.objetivoVarioValor || 0)) * 100) / 100
  // Credit notes legitimately lower the cobrança, so only compare sales without them
  const temNotaCredito = venda.incidencias?.some(i => i.cobranca || i.cobrancaId)
  const diferente = c.valorSemIva != null && !temNotaCredito && Math.abs(Number(c.valorSemIva) - esperado) > 0.01
  return (
    <div className="text-xs mt-1">
      <span className="text-muted-foreground">
        {c.fatura ? `Fatura ${c.fatura}` : "Cobrança sem fatura"}
        {emissao && ` · emitida ${MESES_CURTOS[emissao.getMonth()]} ${emissao.getFullYear()}`}
      </span>
      {diferente && (
        <Link href="/cobrancas" onClick={(e) => e.stopPropagation()} className="block font-semibold text-red-600 dark:text-red-400 hover:underline">
          ⚠ Cobrança com {formatCurrency(Number(c.valorSemIva))} € s/IVA, venda {formatCurrency(esperado)} €
        </Link>
      )}
    </div>
  )
}
