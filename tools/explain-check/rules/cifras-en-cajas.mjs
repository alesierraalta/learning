import { HINTS } from '../hints.mjs';
// #495. Una cantidad que cambia se dibuja, no se escribe en cajas. El alumno rechazó cuatro veces
// la misma figura («siguen siendo cajas con texto dentro»): el presupuesto de la Parte 3 —900k,
// 950k, 50k, 1M— repartido en cuatro pasos de tarjetas y números. Una tarjeta con «900.000 USD»
// dentro es una celda de tabla con borde: no se ve la base crecer hasta el millón. Lo que se ve en
// una figura así es una cantidad de una sola unidad repetida, y para eso el kit dibuja `bars`.
//
// El umbral sale de la lectura del corpus aprobado, no del gusto: sus 8 pasos de `lk-guided` (el
// único del corpus, `integrations/pi/kit/examples/lk-guided.html`; en `content/`,
// `skills/explicacion-interactiva/references/` e `internal/engine/testdata/` no hay ninguno) no
// ponen una sola cifra con unidad en tarjetas ni en números —dibujan con `formula` y `note`, y la
// cifra suelta va en el pie—; el payload real que el alumno rechazó junta 2 y 3 por paso. Dos es
// la primera cuenta que el corpus nunca aprobó: dos valores de la misma unidad ya son una
// comparación, y una comparación de cantidades se dibuja con `bars`, no con dos tarjetas.
const CIFRAS_DE_LA_MISMA_UNIDAD = 2;
// Los bloques que dibujan una cifra en una caja. Si el paso trae además `rows`, `formula` o
// `note`, dibuja otra cosa y no entra en esta regla.
const SOLO_CAJAS = ['cards', 'numbers'];
// Lo que el lector no ve no cuenta: ni la forma de normalización ni los caracteres de ancho cero.
const INVISIBLES = /[\u200B-\u200F\u2060-\u2064\uFEFF]/g;
// La moneda puede ir delante: `$900`, `€900`. Detrás va la unidad escrita: `900.000 USD`,
// `950k`, `1M`, `47,4 %`, `12 meses`.
const SIGNO_DELANTE = /^([$€£¥])\s*/;
const CIFRA_Y_UNIDAD = /^([-−+]?\d(?:[\d.,\u00A0\u202F\u2009 ]*\d)?)\s*([^\d]*)$/;

const legible = (valor) => String(valor ?? '').normalize('NFC').replace(INVISIBLES, '').trim();

// La cifra y la unidad que declara su texto. Sin unidad escrita no hay cantidad que comparar:
// la regla no adivina si «120» son ventas, pasos o grados.
const cantidad = (texto) => {
  const limpio = legible(texto);
  if (!limpio) return null;
  const signo = limpio.match(SIGNO_DELANTE);
  const resto = signo ? limpio.slice(signo[0].length) : limpio;
  const partes = resto.match(CIFRA_Y_UNIDAD);
  if (!partes) return null;
  const unidad = (signo ? signo[1] : partes[2].replace(/[()]/g, '')).trim().replace(/[.,;:]+$/, '').toLowerCase();
  return unidad ? { cifra: partes[1], unidad } : null;
};

// Las cifras de un paso, tal como se leen en sus tarjetas y en sus números.
const cifrasDelPaso = (bloques) => {
  const cifras = [];
  const mirar = (texto) => {
    const c = cantidad(texto);
    if (c) cifras.push({ ...c, texto: legible(texto) });
  };
  for (const bloque of bloques) {
    for (const tarjeta of Array.isArray(bloque?.cards) ? bloque.cards : []) {
      if (tarjeta && typeof tarjeta === 'object') { mirar(tarjeta.value); mirar(tarjeta.note); }
    }
    for (const valor of Array.isArray(bloque?.values) ? bloque.values : []) {
      if (valor && typeof valor === 'object') { mirar(valor.value); mirar(valor.old); }
    }
  }
  return cifras;
};

// Las unidades que el paso repite: una cantidad de la misma unidad dos veces es una comparación.
const unidadesRepetidas = (cifras) => {
  const porUnidad = new Map();
  for (const c of cifras) {
    if (!porUnidad.has(c.unidad)) porUnidad.set(c.unidad, []);
    porUnidad.get(c.unidad).push(c.texto);
  }
  return [...porUnidad]
    .filter(([, textos]) => textos.length >= CIFRAS_DE_LA_MISMA_UNIDAD)
    .map(([unidad, textos]) => ({ unidad, veces: textos.length, textos: [...new Set(textos)] }));
};

export default {
  id: 'cifras-en-cajas',
  hint: HINTS['cifras-en-cajas'],
  check({ figurasDePaso }) {
    const cajas = [];
    let guiados = 0;
    for (const figura of figurasDePaso) {
      if (figura.tag !== 'lk-guided') continue;
      guiados += 1;
      // Lo que la regla no puede leer lo reporta `figuras`; aquí no se da por bueno ni por malo.
      if (figura.ilegible) continue;
      const pasos = Array.isArray(figura.spec.steps) ? figura.spec.steps : [];
      pasos.forEach((paso, i) => {
        const bloques = Array.isArray(paso?.blocks) ? paso.blocks : [];
        if (!bloques.length || !bloques.every((bloque) => SOLO_CAJAS.includes(bloque?.kind))) return;
        const repetidas = unidadesRepetidas(cifrasDelPaso(bloques));
        if (!repetidas.length) return;
        const nombre = legible(paso?.label || paso?.title || `paso ${i + 1}`);
        for (const { unidad, veces, textos } of repetidas) {
          cajas.push(`lk-guided ${guiados} · paso ${i + 1} «${nombre}»: ${veces} cifras en «${unidad}» (${textos.join(', ')}) dentro de tarjetas y números — una cantidad que cambia se dibuja con \`bars\`: una barra por cifra y la misma escala en todos los pasos; una tarjeta es un concepto con su valor, no la cantidad`);
        }
      });
    }
    return {
      ok: cajas.length === 0,
      detail: cajas.length
        ? `${cajas.length} paso(s) dibujan una cantidad como tarjetas o números · una cantidad de una sola unidad que cambia se dibuja con \`bars\` (una barra por cifra, la misma escala en todos los pasos): dos cifras de la misma unidad en un paso son una comparación, no dos conceptos`
        : '',
      items: cajas.map((linea) => ({ linea })),
    };
  },
};
