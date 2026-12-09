/**
 * Nome em português dos campos que as ações da área do cliente devolvem com erro (a chave é a do domínio). Usado na lista de
 * erros do `ClienteForm`; cada formulário pode trocar o nome pelo rótulo da própria tela (`labels`).
 */
export const ROTULOS_CAMPOS: Readonly<Record<string, string>> = {
  // Pet
  name: 'Nome',
  species: 'Espécie',
  size: 'Porte',
  breed: 'Raça',
  birthMonth: 'Nascimento aproximado',
  coat: 'Pelagem',
  careNotes: 'Cuidados',
  file: 'Foto',
  photo: 'Foto',
  petId: 'Pet',
  // Endereço
  label: 'Apelido',
  recipientName: 'Nome de quem recebe',
  postalCode: 'CEP',
  street: 'Rua',
  number: 'Número',
  complement: 'Complemento',
  district: 'Bairro',
  city: 'Cidade',
  state: 'Estado',
  isDefault: 'Endereço padrão',
  // Carrinho e pedido
  productId: 'Produto',
  quantity: 'Quantidade',
  delivery: 'Como receber',
  addressId: 'Endereço',
  quoteToken: 'Frete',
  note: 'Recado',
  // Prêmios
  prizeId: 'Prêmio',
  expectedCostPoints: 'Custo',
  reason: 'Motivo',
  // Conta
  password: 'Senha',
  confirm: 'Confirmação',
  email: 'E-mail',
  phone: 'WhatsApp',
}
