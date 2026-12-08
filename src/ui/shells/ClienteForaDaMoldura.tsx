'use client'
import { useEffect, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useDentroDaMoldura } from './ClienteMain'

/**
 * Para telas que NUNCA vivem dentro da moldura do cliente (a página pública da loja). O layout `(area)` não roda de novo ao
 * navegar: se o cliente perde o vínculo no meio do uso (a loja arquivou o cadastro), o guard o manda para a página pública,
 * que cairia dentro da moldura ainda montada (dois `main`, menu de cliente sobre a página de visitante). Aqui a tela não
 * desenha nada nesse caso e pede a página inteira de novo (`refresh` refaz também o layout, que já sai sem moldura).
 */
export function ClienteForaDaMoldura({ children }: { children: ReactNode }) {
  const dentro = useDentroDaMoldura()
  const router = useRouter()
  useEffect(() => {
    if (dentro) router.refresh()
  }, [dentro, router])
  return dentro ? null : <>{children}</>
}
