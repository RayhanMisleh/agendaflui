type Mensagens = Record<string, { texto: string; ok: boolean }>

/** O que a tela diz depois de enviar (ou remover) a logo: `?logo=<código>`; o código vem da rota de envio. */
export const LOGO: Mensagens = {
  ok: { texto: 'Logo atualizada.', ok: true },
  removed: { texto: 'Logo removida.', ok: true },
  no_file: { texto: 'Escolha uma imagem antes de enviar.', ok: false },
  too_large: { texto: 'A imagem passa de 8 MB. Escolha um arquivo menor.', ok: false },
  not_an_image: { texto: 'Este arquivo não é uma imagem. Envie JPEG, PNG ou WebP.', ok: false },
  unsupported_format: { texto: 'Este formato não é aceito. Envie JPEG, PNG ou WebP.', ok: false },
  too_many_pixels: { texto: 'A imagem é grande demais. Reduza e envie de novo.', ok: false },
  too_small: { texto: 'A imagem é pequena demais. Escolha outra.', ok: false },
  forbidden: { texto: 'Só o dono da conta troca a logo.', ok: false },
  refused: { texto: 'Não foi possível trocar a logo. Tente outra imagem.', ok: false },
}

/** O mesmo para o símbolo (`?simbolo=<código>`). */
export const SIMBOLO: Mensagens = {
  ...LOGO,
  ok: { texto: 'Símbolo atualizado.', ok: true },
  removed: { texto: 'Símbolo removido.', ok: true },
  forbidden: { texto: 'Só o dono da conta troca o símbolo.', ok: false },
  refused: { texto: 'Não foi possível trocar o símbolo. Tente outra imagem.', ok: false },
}

/** O texto ao lado do envio da logo (Começar e Configurações). Com símbolo, é ele que fica no topo do app dos clientes. */
export function dicaDaLogo(marca: { logoUrl: string | null; symbolUrl: string | null }): string {
  if (marca.logoUrl === null) return 'Sem logo, o nome da loja aparece no lugar.'
  return marca.symbolUrl === null ? 'Aparece no app dos seus clientes, na tela de entrada e no menu do painel.' : 'Aparece na tela de entrada e no menu do painel no computador.'
}

export const DICA_DO_SIMBOLO = 'O desenho quadrado da marca. Aparece no topo do app dos seus clientes, na página da loja e no painel pelo celular. Sem símbolo, vale a logo.'
