import { Link, useSearchParams } from 'react-router-dom'
import { useQueries, useQuery } from '@tanstack/react-query'
import { ArrowLeft, Printer } from 'lucide-react'
import { Logo } from '@/components/common/Logo'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { dataLocalISO, formatarData, formatarNumero, formatarTelefone } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { listarAssinaturas, listarEntregas, listarMotoristas, obterEntrega } from './api'
import { JANELAS } from './regras'

/** Romaneio de entregas do dia (impressão / PDF), com data/hora e assinatura digital de cada cliente. */
export function RomaneioPage() {
  const [params, setParams] = useSearchParams()
  const data = params.get('data') ?? dataLocalISO()
  const motorista = params.get('motorista') ?? ''
  const lista = useQuery({
    queryKey: ['logistica', 'romaneio', data],
    queryFn: () => listarEntregas({ data, tipo: 'entrega', status: ['separado', 'agendado', 'em_rota', 'entregue', 'devolvido'] }),
  })
  const motoristas = useQuery({ queryKey: ['logistica', 'motoristas'], queryFn: listarMotoristas })
  const entregas = (lista.data?.linhas ?? []).filter((e) => !motorista || e.motorista_id === motorista)
  const ids = entregas.map((e) => e.id)
  const assinaturas = useQuery({ queryKey: ['logistica', 'assinaturas', ids], queryFn: () => listarAssinaturas(ids), enabled: ids.length > 0 })
  const detalhes = useQueries({ queries: entregas.map((e) => ({ queryKey: ['logistica', 'entrega', e.id], queryFn: () => obterEntrega(e.id) })) })

  if (lista.isLoading) return <Carregando />
  if (lista.error) return <ErroCarregamento mensagem={mensagemErro(lista.error)} />
  const porEntrega = new Map((assinaturas.data ?? []).map((a) => [a.entrega_id, a]))
  const nomeMotorista = motorista ? motoristas.data?.find((m) => m.id === motorista)?.nome : undefined
  const placas = [...new Set(entregas.map((e) => e.veiculo_placa).filter(Boolean))].join(', ')
  const entregues = entregas.filter((e) => e.status === 'entregue').length
  const filtro = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }

  return (
    <div className="min-h-full bg-muted/40 py-6 print:bg-white print:py-0">
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center gap-2 px-4">
        <Button variant="outline" asChild><Link to="/entregas"><ArrowLeft /> Voltar</Link></Button>
        <Input type="date" value={data} onChange={(x) => filtro('data', x.target.value)} className="w-40" aria-label="Data" />
        <NativeSelect value={motorista} onChange={(x) => filtro('motorista', x.target.value)} className="w-52" aria-label="Motorista">
          <option value="">Todos os motoristas</option>
          {motoristas.data?.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
        </NativeSelect>
        <Button className="ml-auto" onClick={() => window.print()}><Printer /> Imprimir / Salvar PDF</Button>
      </div>
      <article className="documento mx-auto max-w-[210mm] bg-white p-[12mm] text-[11px] text-black shadow-lg print:max-w-none print:p-0 print:shadow-none">
        <header className="mb-4 flex items-center justify-between border-b-2 border-primary pb-3">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-sidebar p-1.5"><Logo className="h-14 w-14" /></div>
            <div>
              <p className="text-base font-bold">ROMANEIO DE ENTREGAS</p>
              <p>{formatarData(`${data}T12:00:00`)} · {entregas.length} entrega(s) · {entregues} entregue(s)</p>
            </div>
          </div>
          <p className="text-right">
            Motorista: {nomeMotorista ?? (motorista ? '' : '______________________')}<br />
            Veículo: {placas || '______________________'}
          </p>
        </header>
        {!entregas.length && <p>Nenhuma entrega para esta data.</p>}
        {entregas.map((e, n) => {
          const itens = detalhes[n]?.data?.itens ?? []
          const a = porEntrega.get(e.id)
          return (
            <section key={e.id} className="mb-4 break-inside-avoid rounded-md border p-3">
              <div className="flex justify-between gap-4">
                <div>
                  <p className="text-sm font-bold">{n + 1}. {e.cliente_nome} <span className="font-normal">· Entrega #{e.numero} · Venda #{e.venda_numero}</span></p>
                  <p>{e.logradouro}, {e.numero_endereco}{e.complemento && ` — ${e.complemento}`} · {e.bairro} · {e.cidade}/{e.uf}{e.referencia && ` · Ref.: ${e.referencia}`}</p>
                  <p>Tel.: {formatarTelefone(e.cliente_whatsapp || e.cliente_telefone)} · {e.janela ? JANELAS[e.janela] : 'Sem janela'}{e.motorista_nome && ` · ${e.motorista_nome}`}{e.veiculo_placa && ` · ${e.veiculo_placa}`}</p>
                </div>
                <p className="shrink-0 font-semibold uppercase">{e.status === 'entregue' ? 'Entregue' : e.status === 'devolvido' ? 'Não entregue' : ''}</p>
              </div>
              <table className="mt-2 w-full border-collapse">
                <tbody>
                  {itens.map((i) => (
                    <tr key={i.id} className="border-t">
                      <td className="py-1">{i.produto_descricao}{i.lote_codigo && ` — Lote ${i.lote_codigo}${i.tonalidade ? ` / ${i.tonalidade}` : ''}`}</td>
                      <td className="py-1 text-right">{formatarNumero(i.quantidade_separada || i.quantidade, i.unidade === 'M2' ? 2 : 0)} {i.unidade}{i.eh_revestimento && i.m2_por_caixa ? ` (${Math.round(Number(i.quantidade_separada || i.quantidade) / Number(i.m2_por_caixa))} cx)` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {e.status === 'devolvido' ? (
                <p className="mt-3">Ocorrência: {e.motivo_ocorrencia}</p>
              ) : a ? (
                <div className="mt-3 grid grid-cols-[1fr_auto] items-end gap-4">
                  <div>
                    <img src={a.imagem} alt={`Assinatura de ${a.recebedor_nome}`} className="h-20 max-w-[90mm] object-contain object-left" />
                    <div className="border-t border-neutral-400 pt-1">
                      Recebido por: <b>{a.recebedor_nome}</b>{a.recebedor_documento && ` · Doc.: ${a.recebedor_documento}`} — assinatura digital
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold">{formatarData(a.assinado_em, true)}</p>
                    <p className="font-mono text-[8px] text-neutral-500">SHA-256 {a.imagem_sha256.slice(0, 16)}</p>
                  </div>
                </div>
              ) : e.status === 'entregue' ? (
                <div className="mt-3 grid grid-cols-3 gap-6">
                  <div className="border-t border-neutral-400 pt-1 text-center">{e.recebedor_nome}</div>
                  <div className="border-t border-neutral-400 pt-1 text-center">{e.recebedor_documento ?? 'Documento'}</div>
                  <div className="border-t border-neutral-400 pt-1 text-center">{formatarData(e.entregue_em, true)}</div>
                </div>
              ) : (
                <div className="mt-6 grid grid-cols-3 gap-6">
                  <div className="border-t border-neutral-400 pt-1 text-center">Recebedor</div>
                  <div className="border-t border-neutral-400 pt-1 text-center">Documento</div>
                  <div className="border-t border-neutral-400 pt-1 text-center">Data / hora</div>
                </div>
              )}
            </section>
          )
        })}
      </article>
    </div>
  )
}
