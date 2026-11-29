import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, Loader2, MapPin, Navigation, Phone, Truck, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { AssinaturaPad } from '@/components/common/AssinaturaPad'
import { Field } from '@/components/common/Field'
import { MotivoDialog } from '@/components/common/MotivoDialog'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Qtd } from '@/features/estoque/componentes'
import { formatarData, formatarTelefone } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { confirmarEntrega, entregaMotorista, iniciarRota, obterAssinatura, registrarDevolucao } from './api'
import { assinaturaValida, enderecoLinha, JANELAS, linkMapa, STATUS_ENTREGA } from './regras'

/** Localização do aparelho no momento da assinatura (opcional; não bloqueia a entrega). */
function obterLocalizacao(): Promise<{ latitude: string; longitude: string } | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null)
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60_000 },
    )
  })
}

export function MotoristaEntregaPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['logistica', 'minhas', id], queryFn: () => entregaMotorista(id!) })
  const assinatura = useQuery({ queryKey: ['logistica', 'assinatura', id], queryFn: () => obterAssinatura(id!), enabled: q.data?.status === 'entregue' })
  const [recebedor, setRecebedor] = useState('')
  const [doc, setDoc] = useState('')
  const [png, setPng] = useState<string | null>(null)
  const [ocorrencia, setOcorrencia] = useState(false)
  const inv = () => qc.invalidateQueries({ queryKey: ['logistica'] })

  const rota = useMutation({ mutationFn: () => iniciarRota([id!]), onSuccess: () => { toast.success('Entrega em rota.'); inv() }, onError: (e) => toast.error(mensagemErro(e)) })
  const entregar = useMutation({
    mutationFn: async () => {
      const local = await obterLocalizacao()
      await confirmarEntrega({
        entrega_id: id, recebedor_nome: recebedor.trim(), recebedor_documento: doc.trim(), assinatura: png,
        latitude: local?.latitude ?? '', longitude: local?.longitude ?? '', dispositivo: navigator.userAgent,
      })
    },
    onSuccess: () => { toast.success('Entrega concluída e assinada!'); inv(); navigate('/motorista') },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const naoEntregue = useMutation({
    mutationFn: (motivo: string) => registrarDevolucao(id!, motivo, true),
    onSuccess: () => { toast.success('Ocorrência registrada. A mercadoria volta para a loja e a entrega será reagendada.'); setOcorrencia(false); inv(); navigate('/motorista') },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  if (q.isLoading) return <Carregando />
  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />
  const e = q.data!
  const tel = e.cliente_whatsapp || e.cliente_telefone
  const podeConfirmar = recebedor.trim().length >= 2 && assinaturaValida(png) && !entregar.isPending

  return (
    <div className="mx-auto max-w-3xl pb-10">
      <div className="mb-4 flex items-center gap-3">
        <Button variant="outline" size="icon" asChild><Link to="/motorista" aria-label="Voltar"><ArrowLeft /></Link></Button>
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            Entrega #{e.numero} <Badge variant={STATUS_ENTREGA[e.status].variant}>{STATUS_ENTREGA[e.status].label}</Badge>
          </h1>
          <p className="text-sm text-muted-foreground">Venda #{e.venda_numero} · {e.data_agendada ? formatarData(`${e.data_agendada}T12:00:00`) : 'sem data'}{e.janela && ` · ${JANELAS[e.janela]}`}</p>
        </div>
      </div>

      <Card className="mb-4">
        <CardContent className="space-y-2 p-4 text-sm">
          <p className="text-lg font-semibold">{e.cliente_nome}</p>
          <p className="flex gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span>{enderecoLinha(e)}{e.complemento && ` — ${e.complemento}`}{e.referencia && <span className="block text-muted-foreground">Ref.: {e.referencia}</span>}</span></p>
          {e.observacoes && <p className="rounded-md bg-secondary/60 px-3 py-2">{e.observacoes}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="outline" asChild><a href={linkMapa(e)} target="_blank" rel="noopener noreferrer"><Navigation /> Rota</a></Button>
            {tel && <Button variant="outline" asChild><a href={`tel:${tel}`}><Phone /> {formatarTelefone(tel)}</a></Button>}
          </div>
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardHeader><CardTitle>Mercadoria ({e.itens.length})</CardTitle></CardHeader>
        <CardContent className="p-0">
          <ul className="divide-y">
            {e.itens.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span>{i.produto_descricao}<span className="block text-xs text-muted-foreground">{i.sku}{i.lote_codigo && ` · Lote ${i.lote_codigo}${i.tonalidade ? ` / ${i.tonalidade}` : ''}`}</span></span>
                <Qtd valor={i.quantidade_separada || i.quantidade} unidade={i.unidade} m2PorCaixa={i.eh_revestimento ? i.m2_por_caixa : null} />
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {e.status === 'agendado' && (
        <Button size="lg" className="w-full" onClick={() => rota.mutate()} disabled={rota.isPending}>
          {rota.isPending ? <Loader2 className="animate-spin" /> : <Truck />} Saí para entrega
        </Button>
      )}

      {e.status === 'em_rota' && (
        <Card className="border-primary/60">
          <CardHeader><CardTitle>Assinatura do cliente</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nome de quem recebeu" obrigatorio><Input value={recebedor} onChange={(x) => setRecebedor(x.target.value)} autoComplete="off" className="h-11 text-base" /></Field>
              <Field label="Documento (opcional)"><Input value={doc} onChange={(x) => setDoc(x.target.value)} placeholder="RG ou CPF" inputMode="numeric" className="h-11 text-base" /></Field>
            </div>
            <p className="text-sm text-muted-foreground">Ao assinar, o cliente declara que recebeu a mercadoria acima em perfeito estado.</p>
            <AssinaturaPad onChange={setPng} altura={240} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <Button variant="outline" size="lg" onClick={() => setOcorrencia(true)}><Undo2 /> Não consegui entregar</Button>
              <Button size="lg" onClick={() => entregar.mutate()} disabled={!podeConfirmar}>
                {entregar.isPending ? <Loader2 className="animate-spin" /> : <Check />} Confirmar entrega
              </Button>
            </div>
            {!assinaturaValida(png) && <p className="text-right text-xs text-muted-foreground">Colete a assinatura para concluir.</p>}
          </CardContent>
        </Card>
      )}

      {e.status === 'entregue' && (
        <Card>
          <CardHeader><CardTitle>Comprovante de entrega</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>Recebido por <b>{e.recebedor_nome}</b> em {formatarData(e.entregue_em, true)}</p>
            {assinatura.data && <img src={assinatura.data.imagem} alt="Assinatura do cliente" className="max-h-40 rounded border bg-white" />}
          </CardContent>
        </Card>
      )}
      {e.status === 'devolvido' && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Não entregue: {e.motivo_ocorrencia}</p>}

      <MotivoDialog
        aberto={ocorrencia}
        titulo="Não consegui entregar"
        descricao="Ex.: cliente ausente, endereço não localizado, recusa, avaria. A mercadoria volta ao estoque e a loja reagenda a entrega."
        rotuloConfirmar="Registrar ocorrência"
        destrutivo
        carregando={naoEntregue.isPending}
        onConfirmar={(m) => naoEntregue.mutate(m)}
        onFechar={() => setOcorrencia(false)}
      />
    </div>
  )
}
