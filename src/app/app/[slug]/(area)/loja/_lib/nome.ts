/** Medidas que andam com o número: peso, volume, comprimento e contagem. */
const NUMERO_E_UNIDADE = /(\d)\s+(?=(?:kg|g|mg|ml|l|litros?|m|cm|mm|un|unidades?)(?![\p{L}\p{N}]))/giu

/** O nome do produto com o número preso à unidade ("10,1 kg", "500 ml") por espaço não separável: a quebra de linha nunca separa os dois. */
export function nomeSemQuebra(nome: string): string {
  return nome.replace(NUMERO_E_UNIDADE, '$1 ')
}
