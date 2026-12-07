import { Skeleton } from '@/ui/components'

/** Só o miolo espera: a marca do topo continua na tela. */
export default function Loading() {
  return <Skeleton lines={6} />
}
