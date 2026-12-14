import type { CSSProperties } from 'react'
import { cx } from '../components/cx'

export type ClienteSkeletonVariant = 'inicio' | 'lista' | 'detalhe' | 'fluxo' | 'servicos' | 'perfil' | 'vitrine' | 'produto' | 'pets' | 'premios' | 'quiz'

function Bloco({ w, h, className }: { w?: string; h?: string; className?: string }) {
  const style = { '--w': w, '--h': h } as CSSProperties
  return <span aria-hidden="true" className={`af-skel${className ? ` ${className}` : ''}`} style={style} />
}

function Corpo({ variant }: { variant: ClienteSkeletonVariant }) {
  switch (variant) {
    case 'inicio':
      return (
        <>
          <Bloco h="11rem" className="af-skel--block" />
          <Bloco w="6rem" h="1.25rem" />
          <div className="af-cl-skel__line">
            {Array.from({ length: 5 }, (_, i) => (
              <Bloco key={i} w="11.5rem" h="18rem" className="af-skel--card" />
            ))}
          </div>
          <Bloco w="7rem" h="1.25rem" />
          <div className="af-cl-skel__line">
            {Array.from({ length: 4 }, (_, i) => (
              <Bloco key={i} w="4.5rem" h="4.5rem" className="af-skel--round" />
            ))}
          </div>
          <Bloco w="6rem" h="1.25rem" />
          <Bloco h="13rem" className="af-skel--card" />
        </>
      )
    case 'lista':
      return (
        <div className="af-cl-skel__list">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="af-cl-skel__row">
              <Bloco w="2.5rem" h="2.5rem" className="af-skel--round" />
              <div className="af-cl-skel__grow">
                <Bloco w="55%" />
                <Bloco w="35%" />
              </div>
            </div>
          ))}
        </div>
      )
    case 'detalhe':
      return (
        <>
          <Bloco h="9rem" className="af-skel--card" />
          <Bloco w="70%" h="1.25rem" />
          <Bloco h="0.875rem" />
          <Bloco w="85%" h="0.875rem" />
          <Bloco h="3.25rem" className="af-skel--card" />
        </>
      )
    case 'fluxo':
      return (
        <>
          <Bloco h="0.5rem" />
          <Bloco w="75%" h="2rem" />
          <div className="af-cl-skel__choices">
            {Array.from({ length: 4 }, (_, i) => (
              <Bloco key={i} h="5rem" className="af-skel--card" />
            ))}
          </div>
        </>
      )
    case 'servicos':
      // Os passos de Serviços: a barra de progresso, o título do passo e a grade de cartões de serviço.
      return (
        <>
          <Bloco h="0.5rem" />
          <Bloco w="10rem" h="1.5rem" />
          <div className="af-cl-skel__cards">
            {Array.from({ length: 6 }, (_, i) => (
              <Bloco key={i} h="13rem" className="af-skel--card" />
            ))}
          </div>
        </>
      )
    case 'perfil':
      return (
        <>
          <div className="af-cl-me af-cl-skel__me">
            <Bloco w="7.5rem" h="7.5rem" className="af-skel--round" />
            <Bloco w="11rem" h="1.75rem" />
            <Bloco w="14rem" />
            <Bloco w="8rem" h="2.25rem" />
          </div>
          <Bloco h="10.75rem" className="af-skel--card" />
          <Bloco h="3.25rem" />
        </>
      )
    case 'produto':
      return (
        <div className="af-cl-pdp">
          <Bloco className="af-skel--card af-cl-skel__square" />
          <div className="af-cl-pdp__info">
            <Bloco w="6rem" />
            <Bloco w="85%" h="2.25rem" />
            <Bloco w="8rem" h="2rem" />
            <Bloco w="5rem" />
            <Bloco />
            <Bloco w="92%" />
            <Bloco w="60%" />
            <Bloco h="3.25rem" />
            <Bloco h="8.5rem" className="af-skel--card" />
          </div>
        </div>
      )
    case 'pets':
      return (
        <div className="af-cl-pets">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="af-petcard">
              <Bloco w="3.5rem" h="3.5rem" className="af-skel--round" />
              <div className="af-cl-skel__grow">
                <Bloco w="45%" h="1.25rem" />
                <Bloco w="80%" />
                <Bloco w="65%" />
                <Bloco w="6.5rem" h="2.25rem" />
              </div>
            </div>
          ))}
        </div>
      )
    case 'premios':
      return (
        <>
          <Bloco h="9.25rem" className="af-skel--block" />
          <Bloco w="6rem" h="1.5rem" />
          <div className="af-cl-prizes">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="af-cl-prize">
                <span aria-hidden="true" className="af-cl-prize__media af-cl-skel__media" />
                <Bloco w="80%" h="1.25rem" />
                <Bloco w="95%" />
                <Bloco w="45%" />
                <Bloco h="2.75rem" />
              </div>
            ))}
          </div>
        </>
      )
    case 'quiz':
      // O mesmo cartão do quiz: largura, altura mínima e o meio da tela vêm das classes dele.
      return (
        <div className="af-cl-body">
          <div className="af-cl-quiz">
            <div className="af-cl-quiz__top">
              <Bloco w="1.5rem" h="1.5rem" className="af-skel--round" />
              <Bloco h="0.5rem" />
            </div>
            <div className="af-cl-stage">
              <div className="af-cl-quiz__question af-cl-skel__question">
                <Bloco w="min(18rem, 80%)" h="2.25rem" />
                <Bloco h="4rem" className="af-skel--field" />
              </div>
            </div>
            <div className="af-cl-quiz__foot">
              <Bloco h="3.25rem" />
            </div>
          </div>
        </div>
      )
    case 'vitrine':
      return (
        <>
          <div className="af-cl-skel__line">
            {['4rem', '5.5rem', '6rem', '7rem', '5.5rem'].map((w, i) => (
              <Bloco key={i} w={w} h="2.75rem" />
            ))}
          </div>
          <div className="af-cl-products">
            {Array.from({ length: 10 }, (_, i) => (
              <div key={i} className="af-cl-product" aria-hidden="true">
                <span className="af-cl-product__media" />
                <span className="af-cl-skel__texts">
                  <Bloco w="55%" h="1rem" />
                  <Bloco w="90%" />
                </span>
              </div>
            ))}
          </div>
        </>
      )
  }
}

/**
 * Esqueleto do MIOLO de uma tela da área do cliente: só o cabeçalho e o conteúdo, com blocos que pulsam. A moldura (barra do
 * topo e navegação) é do layout e fica de pé enquanto isto aparece: nada aqui desenha menu. Cada `loading.tsx` escolhe a
 * forma da sua tela e a mesma `width` da página. Sem `PageTransition`: o esqueleto não anima, a página real é que entra.
 */
export function ClienteSkeleton({ variant, width }: { variant: ClienteSkeletonVariant; width?: 'column' | undefined }) {
  if (variant === 'quiz') {
    return (
      <div role="status" className={cx('af-cl-inner', width && `af-cl-inner--${width}`)}>
        <span className="af-sr">Carregando…</span>
        <Corpo variant={variant} />
        {/* O lugar do "feito com", para o cartão parar na mesma altura. */}
        <p className="af-cl-made" aria-hidden="true">
          &nbsp;
        </p>
      </div>
    )
  }
  return (
    <div role="status" className={cx('af-cl-inner', width && `af-cl-inner--${width}`, 'af-cl-skel__body')}>
      <span className="af-sr">Carregando…</span>
      {variant === 'produto' || variant === 'pets' ? (
        <div className="af-cl-skel__head">
          <Bloco w={variant === 'pets' ? '9rem' : '4.5rem'} h={variant === 'pets' ? '2rem' : '1.25rem'} />
          <Bloco w={variant === 'pets' ? '9.5rem' : '2.75rem'} h="2.75rem" />
        </div>
      ) : (
        <Bloco w="12rem" h="2rem" />
      )}
      <Corpo variant={variant} />
    </div>
  )
}
