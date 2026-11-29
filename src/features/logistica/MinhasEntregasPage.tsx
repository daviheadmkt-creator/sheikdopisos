import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ChevronRight, Loader2, MapPin, Navigation, Phone, RefreshCw, Truck, UserX } from 'lucide-react'
import { toast } from 'sonner'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useAuth } from '@/features/auth/AuthProvider'
import { formatarData, formatarTelefone } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { iniciarRota, minhasEntregas, type EntregaMotorista } from './api'
import { enderecoLinha, JANELAS, linkMapa, STATUS_ENTREGA } from './regras'

/** Tela do motorista (tablet/celular): entregas atribuídas a ele. */
export function MinhasEntregasPage() {
  const { usuario } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['logistica', 'minhas'], queryFn: minhasEntregas, refetchInterval: 60_000 })
  const rota = useMutation({
    mutationFn: (ids: string[]) => iniciarRota(ids),
    onSuccess: (n) => { toast.success(n > 1 ? `${n} entregas em rota.` : 'Entrega em rota.'); qc.invalidateQueries({ queryKey: ['logistica'] }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  if (q.isLoading) return <Carregando />
  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />

  if (q.data === null)
    return (
      <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-3 px-4 text-center">
        <div className="rounded-full bg-secondary p-4"><UserX className="h-8 w-8 text-muted-foreground" /></div>
        <h1 className="text-xl font-semibold">Usuário sem motorista vinculado</h1>
        <p className="text-sm text-muted-foreground">
          Peça à logística para vincular o seu usuário ({usuario?.nome}) a um motorista em <b>Entregas › Motoristas e veículos</b>.
        </p>
      </div>
    )

  const todas = q.data ?? []
  const aFazer = todas.filter((e) => e.status === 'agendado' || e.status === 'em_rota')
  const feitas = todas.filter((e) => e.status === 'entregue' || e.status === 'devolvido')
  const agendadas = aFazer.filter((e) => e.status === 'agendado')

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Minhas Entregas</h1>
          <p className="text-sm text-muted-foreground">{aFazer.length} para entregar · {feitas.length} concluída(s) nos últimos 7 dias</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" onClick={() => q.refetch()} aria-label="Atualizar"><RefreshCw className={q.isFetching ? 'animate-spin' : ''} /></Button>
          {agendadas.length > 1 && (
            <Button size="lg" onClick={() => rota.mutate(agendadas.map((e) => e.id))} disabled={rota.isPending}>
              {rota.isPending ? <Loader2 className="animate-spin" /> : <Truck />} Sair com todas ({agendadas.length})
            </Button>
          )}
        </div>
      </div>

      {!aFazer.length && (
        <Card><CardContent className="py-10 text-center text-muted-foreground">Nenhuma entrega pendente para você. 👍</CardContent></Card>
      )}
      <div className="space-y-3">
        {aFazer.map((e, n) => <CartaoEntrega key={e.id} e={e} ordem={n + 1} onSair={() => rota.mutate([e.id])} saindo={rota.isPending} />)}
      </div>

      {feitas.length > 0 && (
        <>
          <h2 className="mb-2 mt-8 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Concluídas</h2>
          <ul className="divide-y rounded-lg border bg-card">
            {feitas.map((e) => (
              <li key={e.id}>
                <Link to={`/motorista/${e.id}`} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-accent/50">
                  <span>
                    <span className="font-medium">#{e.numero} · {e.cliente_nome}</span>
                    <span className="block text-xs text-muted-foreground">
                      {e.status === 'entregue' ? `Entregue ${formatarData(e.entregue_em, true)} · ${e.recebedor_nome ?? ''}` : `Não entregue: ${e.motivo_ocorrencia ?? ''}`}
                    </span>
                  </span>
                  {e.assinado_em ? <CheckCircle2 className="h-5 w-5 text-success" /> : <Badge variant={STATUS_ENTREGA[e.status].variant}>{STATUS_ENTREGA[e.status].label}</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function CartaoEntrega({ e, ordem, onSair, saindo }: { e: EntregaMotorista; ordem: number; onSair: () => void; saindo: boolean }) {
  const tel = e.cliente_whatsapp || e.cliente_telefone
  return (
    <Card className={e.status === 'em_rota' ? 'border-primary/60' : ''}>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-lg font-semibold leading-tight">{ordem}. {e.cliente_nome}</p>
            <p className="text-xs text-muted-foreground">
              Entrega #{e.numero} · Venda #{e.venda_numero} · {e.data_agendada ? formatarData(`${e.data_agendada}T12:00:00`) : 'sem data'}
              {e.janela && ` · ${JANELAS[e.janela]}`} · {e.itens.length} item(ns)
            </p>
          </div>
          <Badge variant={STATUS_ENTREGA[e.status].variant}>{STATUS_ENTREGA[e.status].label}</Badge>
        </div>
        <p className="flex gap-2 text-sm">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span>{enderecoLinha(e)}{e.complemento && ` — ${e.complemento}`}{e.referencia && <span className="block text-muted-foreground">Ref.: {e.referencia}</span>}</span>
        </p>
        {e.observacoes && <p className="rounded-md bg-secondary/60 px-3 py-2 text-sm">{e.observacoes}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><a href={linkMapa(e)} target="_blank" rel="noopener noreferrer"><Navigation /> Rota</a></Button>
          {tel && <Button variant="outline" asChild><a href={`tel:${tel}`}><Phone /> {formatarTelefone(tel)}</a></Button>}
          <div className="ml-auto flex gap-2">
            {e.status === 'agendado' && <Button onClick={onSair} disabled={saindo}><Truck /> Saí para entrega</Button>}
            {e.status === 'em_rota' ? (
              <Button size="lg" asChild><Link to={`/motorista/${e.id}`}>Cheguei — Entregar <ChevronRight /></Link></Button>
            ) : (
              <Button variant="ghost" asChild><Link to={`/motorista/${e.id}`}>Detalhes <ChevronRight /></Link></Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
