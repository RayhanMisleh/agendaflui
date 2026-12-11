'use client'
import { useState } from 'react'
import { BrandPreview, ColorField, ImageUpload } from '@/ui/components'
import type { ImageUploadNotice } from '@/ui/components'
import { previewTheme } from '@/shared/theme/preview'
import { THEME_WARNING_TEXT } from '@/shared/theme/derive'
import type { CoverMaterial } from '@/shared/theme/derive'
import { PainelForm } from '../../_lib/PainelForm'
import type { EstadoPainel } from '../../_lib/PainelForm'
import { dicaDaLogo } from '../../_lib/logo-mensagens'
import { salvarMarca } from '../actions'

/** Passo 2: logo e as duas cores, com a prévia do painel mudando enquanto a pessoa escolhe. */
export function PassoMarca({
  version,
  storeName,
  primary,
  accent,
  material,
  logoUrl,
  symbolUrl,
  logoAviso,
}: {
  version: number
  storeName: string
  primary: string
  accent: string
  material: CoverMaterial
  logoUrl: string | null
  symbolUrl: string | null
  logoAviso: ImageUploadNotice | null
}) {
  const inicial: EstadoPainel = { ok: false, message: null, fields: {}, values: { primary, accent } }
  return (
    <div className="af-onb__brand">
      <ImageUpload variant="logo" action="/painel/comecar/logo" label="Logo da loja" src={logoUrl} notice={logoAviso} hint={dicaDaLogo({ logoUrl, symbolUrl })} />
      <PainelForm action={salvarMarca} initial={inicial} submit="Salvar e continuar" labels={{ primary: 'Cor principal', accent: 'Cor de destaque' }}>
        {(state) => (
          <Cores version={version} storeName={storeName} material={material} logoUrl={logoUrl} primary={state.values.primary ?? primary} accent={state.values.accent ?? accent} erros={state.fields} />
        )}
      </PainelForm>
    </div>
  )
}

function Cores({
  version,
  storeName,
  material,
  logoUrl,
  primary: p0,
  accent: a0,
  erros,
}: {
  version: number
  storeName: string
  material: CoverMaterial
  logoUrl: string | null
  primary: string
  accent: string
  erros: Record<string, string>
}) {
  const [primary, setPrimary] = useState(p0)
  const [accent, setAccent] = useState(a0)
  const { warnings } = previewTheme({ primary, accent, material })
  return (
    <>
      <input type="hidden" name="version" value={String(version)} />
      <div className="af-formgrid">
        <ColorField
          label="Cor principal"
          name="primary"
          value={primary}
          onChange={setPrimary}
          {...(erros.primary ? { error: erros.primary } : {})}
          {...(warnings.includes('text_adjusted') ? { warning: THEME_WARNING_TEXT.text_adjusted } : {})}
        />
        <ColorField
          label="Cor de destaque"
          name="accent"
          value={accent}
          onChange={setAccent}
          {...(erros.accent ? { error: erros.accent } : {})}
          {...(warnings.includes('accent_adjusted') ? { warning: THEME_WARNING_TEXT.accent_adjusted } : {})}
        />
      </div>
      <BrandPreview businessName={storeName} brand={{ primary, accent, material, logoUrl }} />
    </>
  )
}
