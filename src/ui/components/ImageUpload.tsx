'use client'
import { useEffect, useId, useRef, useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import { Camera, ImagePlus, Trash2 } from 'lucide-react'
import { Avatar } from './Avatar'
import { Button } from './Button'
import { SubmitButton } from './SubmitButton'
import { cx } from './cx'

/** Teto do arquivo, o mesmo do servidor (8 MiB). */
const MAX_BYTES = 8 * 1024 * 1024
const ACEITOS = ['image/jpeg', 'image/png', 'image/webp']
/** Envio que não terminou nesse tempo (rede caiu, a pessoa parou a página) libera a área de novo. */
const LIMITE_MS = 60_000

/** O que a rota respondeu no envio anterior (`?logo=ok`, `?foto=too_large`...), já em texto. */
export type ImageUploadNotice = { texto: string; ok: boolean }

type Forma = 'logo' | 'square' | 'wide' | 'round'

const PALAVRA: Record<Forma, string> = { logo: 'logo', square: 'imagem', wide: 'imagem', round: 'foto' }

/** Por que o arquivo não serve, ou `null`. Sem tipo informado pelo aparelho, quem decide é o servidor. */
function recusa(arquivo: File): string | null {
  if (arquivo.type !== '' && !ACEITOS.includes(arquivo.type)) return 'Este arquivo não serve. Escolha uma imagem JPEG, PNG ou WebP.'
  if (arquivo.size > MAX_BYTES) return 'A imagem passa de 8 MB. Escolha um arquivo menor.'
  return null
}

/**
 * O envio de imagem de todo o sistema. Tocar em qualquer lugar da área abre o seletor; no computador também dá para arrastar
 * e soltar. Escolheu: mostra a prévia e envia sozinho, ou diz na hora por que o arquivo não serve. Por baixo é um formulário
 * POST multipart (campo `file`, e `intent=remove` para tirar) que a rota responde voltando à tela; sem JavaScript aparecem
 * o controle do navegador e o botão de enviar.
 *
 * Formas: `logo` (quadro claro com a imagem contida), `square` (o mesmo, quadrado), `wide` (16:9) e `round` (foto redonda com
 * o botão de câmera). Nas três primeiras `children` é texto ao lado, depois da dica; na redonda é o que vem junto da foto (nome e
 * e-mail), embaixo dela (`align="center"`) ou ao lado (`align="start"`).
 */
export function ImageUpload(p: {
  action: string
  variant: Forma
  /** O que é a imagem ("Logo", "Foto de Thor"): título ao lado do quadro e nome do campo para o leitor de tela. */
  label: string
  src: string | null
  hint?: ReactNode
  notice?: ImageUploadNotice | null
  /** Campos a mais do formulário (por exemplo, para onde voltar). */
  fields?: Record<string, string>
  /** Id do trecho da página a que o navegador volta depois do envio. */
  anchor?: string
  /** Foto redonda: de quem são as iniciais enquanto não há foto, ou o desenho no lugar delas. */
  name?: string
  placeholder?: ReactNode
  align?: 'center' | 'start'
  children?: ReactNode
}) {
  const { variant, label, src, align = 'center' } = p
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const campo = useRef<HTMLInputElement>(null)
  const [previa, setPrevia] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [sobre, setSobre] = useState(false)
  const palavra = PALAVRA[variant]
  const redonda = variant === 'round'

  // A URL de prévia vive enquanto a imagem escolhida está na tela; trocar a escolha ou sair do componente a revoga.
  useEffect(() => {
    if (previa === null) return
    return () => URL.revokeObjectURL(previa)
  }, [previa])

  useEffect(() => {
    if (!enviando) return
    const limpar = () => {
      setEnviando(false)
      setPrevia(null)
      if (campo.current) campo.current.value = ''
    }
    const tempo = setTimeout(() => {
      limpar()
      setErro('O envio demorou demais. Confira a internet e tente de novo.')
    }, LIMITE_MS)
    // Voltar pelo histórico traz a página do cache como ela estava ao enviar.
    const aoVoltar = (e: PageTransitionEvent) => {
      if (e.persisted) limpar()
    }
    window.addEventListener('pageshow', aoVoltar)
    return () => {
      clearTimeout(tempo)
      window.removeEventListener('pageshow', aoVoltar)
    }
  }, [enviando])

  function enviar() {
    const arquivo = campo.current?.files?.[0]
    if (!arquivo || !campo.current) return
    const motivo = recusa(arquivo)
    if (motivo !== null) {
      campo.current.value = ''
      setPrevia(null)
      setErro(motivo)
      return
    }
    setErro(null)
    setPrevia(URL.createObjectURL(arquivo))
    setEnviando(true)
    form.current?.requestSubmit()
  }

  // Quem escolheu a imagem antes de o JavaScript assumir não precisa escolher de novo.
  useEffect(() => {
    const cedo = setTimeout(enviar, 0)
    return () => clearTimeout(cedo)
  }, [])

  // O trecho da página pode chegar depois do esqueleto, quando o navegador já desistiu de ir até a âncora.
  const { anchor } = p
  useEffect(() => {
    if (anchor && window.location.hash === `#${anchor}`) document.getElementById(anchor)?.scrollIntoView()
  }, [anchor])

  const temArquivo = (e: DragEvent) => !enviando && Array.from(e.dataTransfer.types).includes('Files')
  function soltar(e: DragEvent<HTMLFormElement>) {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return
    e.preventDefault()
    setSobre(false)
    const primeiro = e.dataTransfer.files[0]
    if (enviando || !primeiro || !campo.current) return
    const um = new DataTransfer()
    um.items.add(primeiro)
    campo.current.files = um.files
    enviar()
  }

  const mostrada = previa ?? src
  const aviso = erro !== null ? { texto: erro, ok: false } : p.notice
  const trocar = src !== null

  const area = (
    <div className="af-up__pick">
      <input
        ref={campo}
        id={id}
        className="af-up__file"
        type="file"
        name="file"
        accept={ACEITOS.join(',')}
        aria-label={label}
        aria-describedby={`${id}-info`}
        onChange={enviar}
        onClick={(e) => {
          if (enviando) e.preventDefault()
        }}
      />
      <label htmlFor={id} className="af-up__area">
        {redonda ? (
          <>
            <span className="af-up__round">
              {mostrada ? (
                // eslint-disable-next-line @next/next/no-img-element -- foto do armazenamento (ou escolhida agora); sem otimização aqui
                <img src={mostrada} alt="" className="af-up__img" />
              ) : (
                (p.placeholder ?? <Avatar name={p.name ?? label} className="af-up__initials" />)
              )}
              {enviando ? <span className="af-up__veil" aria-hidden="true" /> : null}
            </span>
            <span className="af-up__camera" aria-hidden="true">
              <Camera size={18} />
            </span>
          </>
        ) : (
          <span className="af-up__frame">
            {mostrada ? (
              // eslint-disable-next-line @next/next/no-img-element -- imagem do armazenamento (ou escolhida agora); sem otimização aqui
              <img src={mostrada} alt="" className="af-up__img" />
            ) : (
              <span className="af-up__empty">
                <span className="af-up__icon">
                  <ImagePlus size={22} aria-hidden="true" />
                </span>
                <strong>{`Escolher ${palavra}`}</strong>
                <span className="af-up__drag">ou arraste para cá</span>
              </span>
            )}
            {enviando ? <span className="af-up__veil" aria-hidden="true" /> : null}
            {sobre ? <span className="af-up__drop">Solte para enviar</span> : null}
          </span>
        )}
      </label>
    </div>
  )

  const acoes = (
    <div className="af-up__actions" hidden={enviando}>
      {trocar || redonda ? (
        <label htmlFor={id} className="af-button af-button--secondary af-button--sm af-up__change">
          <span className="af-button__label">{trocar ? `Trocar ${palavra}` : `Adicionar ${palavra}`}</span>
        </label>
      ) : null}
      {trocar ? (
        <SubmitButton name="intent" value="remove" variant="ghost" size="sm" icon={<Trash2 size={16} />} aria-label={`Remover ${palavra}: ${label}`}>
          Remover
        </SubmitButton>
      ) : null}
    </div>
  )

  const retorno = (
    <div className="af-up__status">
      <p role="status" className={enviando ? 'af-up__sending' : 'af-sr'}>
        {enviando ? 'Enviando…' : ''}
      </p>
      {aviso && !enviando ? (
        <p role={aviso.ok ? 'status' : 'alert'} className={aviso.ok ? 'af-acctform__ok' : 'af-up__error'}>
          {aviso.texto}
        </p>
      ) : null}
    </div>
  )

  return (
    <form
      ref={form}
      method="post"
      action={p.anchor ? `${p.action}#${p.anchor}` : p.action}
      encType="multipart/form-data"
      className={cx('af-up', `af-up--${variant}`, redonda && `af-up--${align}`)}
      data-over={sobre || undefined}
      aria-busy={enviando || undefined}
      onDragEnter={(e) => {
        if (temArquivo(e)) setSobre(true)
      }}
      onDragOver={(e) => {
        if (temArquivo(e)) e.preventDefault()
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setSobre(false)
      }}
      onDrop={soltar}
    >
      {Object.entries(p.fields ?? {}).map(([nome, valor]) => (
        <input key={nome} type="hidden" name={nome} value={valor} />
      ))}
      {area}
      <div className="af-up__body">
        {redonda ? null : <p className="af-up__title">{label}</p>}
        {redonda ? p.children : null}
        <div id={`${id}-info`} className={redonda ? 'af-sr' : 'af-up__hint'}>
          {p.hint ? <p>{p.hint}</p> : null}
          <p>JPEG, PNG ou WebP, até 8 MB.</p>
        </div>
        {redonda ? null : p.children}
        {acoes}
        {retorno}
        <noscript>
          <Button type="submit" variant="primary" size="sm">{`Enviar ${palavra}`}</Button>
        </noscript>
      </div>
    </form>
  )
}
