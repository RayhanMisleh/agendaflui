'use client'
import { useState } from 'react'
import { BrandPreview, ColorField, Field, FoldablePreview, ImageUpload, Input, SidebarStylePicker } from '@/ui/components'
import { previewTheme } from '@/shared/theme/preview'
import { THEME_WARNING_TEXT } from '@/shared/theme/derive'
import { ACCENT_FIELD_LABEL, PRIMARY_FIELD_LABEL } from '@/shared/theme/labels'
import type { CoverMaterial } from '@/shared/theme/derive'
import { ContaForm } from './ContaForm'
import { estadoInicial } from './forms'
import type { AcaoConta, Campos } from './forms'

export type Imagens = { logo: string | null; symbol: string | null; favicon: string | null; loginImage: string | null }

/** Marca da conta: o formulário e a prévia ao vivo lado a lado. As cores e o material trocam a prévia na hora, sem enviar. */
export function MarcaForm({ action, valores, logoUrl }: { action: AcaoConta; valores: Campos; logoUrl: string | null }) {
  const [v, setV] = useState({
    displayName: valores.displayName ?? '',
    primary: valores.primary ?? '',
    accent: valores.accent ?? '',
    material: (valores.material ?? 'LEATHER') as CoverMaterial,
  })
  const set = <K extends keyof typeof v>(k: K, valor: (typeof v)[K]) => setV((p) => ({ ...p, [k]: valor }))
  const { warnings } = previewTheme(v)
  const avisoPrincipal = warnings.includes('text_adjusted') ? THEME_WARNING_TEXT.text_adjusted : undefined
  const avisoDestaque = warnings.includes('accent_adjusted') ? THEME_WARNING_TEXT.accent_adjusted : undefined

  return (
    <div className="af-wizard__layout af-wizard__layout--aside">
      <div className="af-wizard__main">
        <ContaForm action={action} initial={estadoInicial(valores)} submit="Salvar marca">
          {({ fields }) => (
            <>
              <div className="af-wizard__grid">
                <Field label="Nome de exibição" hint="Aparece na barra lateral do painel e nos e-mails." error={fields.displayName}>
                  <Input name="displayName" value={v.displayName} onChange={(e) => set('displayName', e.target.value)} autoComplete="off" />
                </Field>
                <span />
                <ColorField label={PRIMARY_FIELD_LABEL} name="primary" value={v.primary} onChange={(c) => set('primary', c)} {...(fields.primary ? { error: fields.primary } : {})} {...(avisoPrincipal ? { warning: avisoPrincipal } : {})} />
                <ColorField label={ACCENT_FIELD_LABEL} name="accent" value={v.accent} onChange={(c) => set('accent', c)} {...(fields.accent ? { error: fields.accent } : {})} {...(avisoDestaque ? { warning: avisoDestaque } : {})} />
              </div>
              <SidebarStylePicker name="material" value={v.material} onChange={(m) => set('material', m)} primary={v.primary} accent={v.accent} />
            </>
          )}
        </ContaForm>
      </div>
      <FoldablePreview className="af-wizard__aside">
        <BrandPreview businessName={v.displayName} brand={{ ...v, logoUrl }} />
      </FoldablePreview>
    </div>
  )
}

const SLOTS: ReadonlyArray<{ slot: keyof Imagens; variant: 'logo' | 'square' | 'wide'; label: string; hint: string }> = [
  { slot: 'logo', variant: 'logo', label: 'Logo', hint: 'Aparece na barra lateral do painel.' },
  { slot: 'loginImage', variant: 'wide', label: 'Imagem de entrada', hint: 'A imagem da tela de entrada da conta.' },
  { slot: 'symbol', variant: 'square', label: 'Símbolo', hint: 'A marca em tamanho pequeno, para o menu recolhido.' },
  { slot: 'favicon', variant: 'square', label: 'Favicon', hint: 'O ícone da aba do navegador. Use uma imagem quadrada.' },
]

/** Uma ficha por imagem da marca: escolher já envia. O resultado volta na URL (`?imagem=`), no alto do cartão Imagens. */
export function ImagensForm({ businessId, imagens }: { businessId: string; imagens: Imagens }) {
  return (
    <div className="af-imgslots">
      {SLOTS.map((s) => (
        <ImageUpload key={s.slot} variant={s.variant} action={`/contas/${businessId}/imagens/${s.slot}`} anchor="imagens" label={s.label} hint={s.hint} src={imagens[s.slot]} />
      ))}
    </div>
  )
}
