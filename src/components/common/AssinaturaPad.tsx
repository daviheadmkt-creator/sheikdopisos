import { useCallback, useEffect, useRef, useState } from 'react'
import { Eraser } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Quadro de assinatura para tela de toque (dedo ou caneta) e mouse.
 * Devolve a imagem em PNG (data URL) a cada traço, ou null quando vazio.
 */
export function AssinaturaPad({ onChange, className, altura = 220 }: { onChange: (png: string | null) => void; className?: string; altura?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const desenhando = useRef(false)
  const ultimo = useRef<{ x: number; y: number } | null>(null)
  const pontos = useRef(0)
  const [vazio, setVazio] = useState(true)
  const aoMudar = useRef(onChange)
  aoMudar.current = onChange

  // Ajusta a resolução do canvas à tela (nítido em tablets com alta densidade)
  const preparar = useCallback(() => {
    const c = canvas.current
    if (!c) return
    const r = c.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    c.width = Math.round(r.width * dpr)
    c.height = Math.round(r.height * dpr)
    const ctx = c.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.lineWidth = 2.6
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#111827'
    pontos.current = 0
    setVazio(true)
    aoMudar.current(null)
  }, [])

  useEffect(() => {
    preparar()
    // girar o tablet muda o tamanho: limpa para não distorcer a assinatura
    const aoGirar = () => preparar()
    window.addEventListener('orientationchange', aoGirar)
    // dentro de diálogos o tamanho final só existe após a animação de abertura
    const obs = new ResizeObserver(() => { if (pontos.current === 0 && !desenhando.current) preparar() })
    if (canvas.current) obs.observe(canvas.current)
    return () => { window.removeEventListener('orientationchange', aoGirar); obs.disconnect() }
  }, [preparar])

  const posicao = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const iniciar = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    desenhando.current = true
    const p = posicao(e)
    ultimo.current = p
    const ctx = e.currentTarget.getContext('2d')!
    ctx.beginPath()
    ctx.arc(p.x, p.y, 1.2, 0, Math.PI * 2)
    ctx.fillStyle = '#111827'
    ctx.fill()
  }

  const mover = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!desenhando.current || !ultimo.current) return
    e.preventDefault()
    const ctx = e.currentTarget.getContext('2d')!
    const p = posicao(e)
    ctx.beginPath()
    ctx.moveTo(ultimo.current.x, ultimo.current.y)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
    ultimo.current = p
    pontos.current++
  }

  const terminar = () => {
    if (!desenhando.current) return
    desenhando.current = false
    ultimo.current = null
    // exige um traço mínimo (evita "assinatura" de um toque acidental)
    if (pontos.current < 8) return
    setVazio(false)
    aoMudar.current(exportar(canvas.current!))
  }

  return (
    <div className={cn('space-y-2', className)}>
      <div className="relative overflow-hidden rounded-lg border-2 border-dashed border-primary/50 bg-white">
        <canvas
          ref={canvas}
          className="block w-full cursor-crosshair touch-none select-none"
          style={{ height: altura }}
          onPointerDown={iniciar}
          onPointerMove={mover}
          onPointerUp={terminar}
          onPointerCancel={terminar}
          onPointerLeave={terminar}
          aria-label="Área para assinatura do cliente"
        />
        <div className="pointer-events-none absolute inset-x-6 bottom-10 border-b border-neutral-300" />
        {vazio && <p className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-xs text-neutral-400">Assine aqui com o dedo ou a caneta</p>}
      </div>
      <Button type="button" variant="outline" size="sm" onClick={preparar}><Eraser /> Limpar assinatura</Button>
    </div>
  )
}

/** PNG com fundo branco (legível no romaneio impresso e em modo escuro). */
function exportar(c: HTMLCanvasElement) {
  const escala = Math.min(1, 900 / c.width) // limita o tamanho do arquivo
  const out = document.createElement('canvas')
  out.width = Math.round(c.width * escala)
  out.height = Math.round(c.height * escala)
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.drawImage(c, 0, 0, out.width, out.height)
  return out.toDataURL('image/png')
}
