import { Fragment } from 'react'

/** Texto de código (`billing.subscription_created`, `ConnectionError`) que só quebra depois de "." ou "_" ou entre palavras em camelCase. */
export function Codigo({ texto }: { texto: string }) {
  const partes = texto.split(/(?<=[._])|(?<=[a-z0-9])(?=[A-Z])/)
  return (
    <code>
      {partes.map((p, i) => (
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          {p}
        </Fragment>
      ))}
    </code>
  )
}
