import type { CSSProperties } from 'react'
import { SkeletonTransition } from '../shells/PageTransition'
import type { ShellPageWidth } from '../shells/ShellPage'
import { cx } from './cx'

export type ShellSkeletonVariant = 'dashboard' | 'list' | 'detail' | 'form' | 'planner'

function Bloco({ w, h, className }: { w?: string; h?: string; className?: string }) {
  const style = { '--w': w, '--h': h } as CSSProperties
  return <span aria-hidden="true" className={`af-skel${className ? ` ${className}` : ''}`} style={style} />
}

function Linhas({ n }: { n: number }) {
  return (
    <div className="af-shellskel__card">
      {Array.from({ length: n }, (_, i) => (
        <Bloco key={i} w={i === n - 1 ? '58%' : i % 2 ? '92%' : '100%'} />
      ))}
    </div>
  )
}

function Corpo({ variant }: { variant: ShellSkeletonVariant }) {
  switch (variant) {
    case 'dashboard':
      return (
        <>
          <div className="af-shellskel__stats">
            <Bloco h="5.5rem" className="af-skel--card" />
            <Bloco h="5.5rem" className="af-skel--card" />
            <Bloco h="5.5rem" className="af-skel--card" />
          </div>
          <div className="af-shellskel__pair">
            <Linhas n={5} />
            <Linhas n={4} />
          </div>
        </>
      )
    case 'list':
      return (
        <>
          <Bloco w="min(24rem, 100%)" h="2.75rem" className="af-skel--field" />
          <div className="af-shellskel__card">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="af-shellskel__row">
                <Bloco w="2.5rem" h="2.5rem" className="af-skel--round" />
                <div className="af-shellskel__grow">
                  <Bloco w="55%" />
                  <Bloco w="35%" />
                </div>
              </div>
            ))}
          </div>
        </>
      )
    case 'detail':
      return (
        <div className="af-shellskel__pair">
          <Linhas n={6} />
          <Linhas n={4} />
        </div>
      )
    case 'form':
      return (
        <div className="af-shellskel__card">
          {['6rem', '9rem', '7rem', '8rem'].map((w) => (
            <div key={w} className="af-shellskel__grow">
              <Bloco w={w} />
              <Bloco h="2.75rem" className="af-skel--field" />
            </div>
          ))}
          <Bloco w="10rem" h="2.75rem" />
        </div>
      )
    case 'planner':
      return (
        <>
          <div className="af-shellskel__card">
            <div className="af-shellskel__tools">
              <Bloco w="2.75rem" h="2.75rem" className="af-skel--field" />
              <Bloco w="min(12rem, 40%)" h="2.75rem" className="af-skel--field" />
              <Bloco w="2.75rem" h="2.75rem" className="af-skel--field" />
              <Bloco w="5rem" h="2.75rem" className="af-skel--field" />
              <Bloco w="min(14rem, 30%)" h="2.75rem" className="af-skel--field af-shellskel__push" />
            </div>
            <div className="af-shellskel__strip">
              {Array.from({ length: 7 }, (_, i) => (
                <Bloco key={i} h="3.5rem" className="af-skel--field" />
              ))}
            </div>
            <div className="af-shellskel__tools">
              <Bloco w="7rem" h="2.5rem" className="af-skel--field" />
              <Bloco w="7rem" h="2.5rem" className="af-skel--field" />
              <Bloco w="7rem" h="2.5rem" className="af-skel--field" />
            </div>
            <div className="af-shellskel__tools">
              <Bloco w="min(16rem, 50%)" />
              <Bloco w="9rem" h="2.75rem" className="af-skel--field af-shellskel__push" />
            </div>
          </div>
          <Bloco className="af-skel--card af-shellskel__agenda" />
        </>
      )
  }
}

/**
 * Esqueleto do miolo de uma tela: o mesmo cabeçalho e a mesma largura da página (`ShellPage`), com blocos que pulsam no
 * lugar do conteúdo. A moldura (barra lateral, topo e menu) mora no layout e fica viva em volta dele: o esqueleto nunca
 * a desenha, senão o menu piscaria a cada clique. Cada `loading.tsx` escolhe a forma da sua tela.
 */
export function ShellSkeleton({ variant, nested = false, width }: { variant: ShellSkeletonVariant; nested?: boolean; width?: ShellPageWidth | undefined }) {
  // Dentro de um layout que já desenha a página (`ShellPage`, como a ficha da conta no painel dev), só o corpo pulsa:
  // repetir o cabeçalho e a largura da página aninharia um título fantasma sob as abas.
  if (nested) {
    return (
      <SkeletonTransition>
        <div role="status" className="af-shellskel__body">
          <span className="af-sr">Carregando</span>
          <Corpo variant={variant} />
        </div>
      </SkeletonTransition>
    )
  }
  return (
    <SkeletonTransition>
      <div role="status" className={cx('af-shell__inner', width && `af-shell__inner--${width}`)}>
        <span className="af-sr">Carregando</span>
        <div className="af-shell__head">
          <Bloco w="12rem" h="2rem" />
        </div>
        <div className="af-shell__body af-shellskel__body">
          <Corpo variant={variant} />
        </div>
      </div>
    </SkeletonTransition>
  )
}
