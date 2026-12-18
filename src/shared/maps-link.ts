/** Link de mapa do Google Maps por endereço, sem chave nem API. */
export function mapsUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
}
