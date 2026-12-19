// Para abrir a Valeria desde cualquier pantalla con una pregunta ya escrita
// (p. ej. "✨ ¿Por dónde empiezo hoy?" en la bitácora de Mi día).
// El chat (components/ValeraAIChatAdmin.tsx) escucha y la manda solo.
type Oyente = (texto: string) => void
const oyentes = new Set<Oyente>()

export function pedirAValeria(texto: string) {
  oyentes.forEach(o => o(texto))
}

export function escucharPedidosValeria(o: Oyente): () => void {
  oyentes.add(o)
  return () => { oyentes.delete(o) }
}

// Valeria anotó algo: la bitácora abierta vuelve a cargar.
const oyentesBitacora = new Set<() => void>()
export function avisarBitacora() { oyentesBitacora.forEach(o => o()) }
export function escucharBitacora(o: () => void): () => void {
  oyentesBitacora.add(o)
  return () => { oyentesBitacora.delete(o) }
}
