---
tipo: explicacion
nodo: restricciones-costos-reservas
nivel: básico
---

# Parte 3 — Estructura presupuestaria

El hospital organiza sus fondos con orden.
Cada fondo tiene un fin claro.

**Línea base de costo**: es el presupuesto oficial aprobado.

<lk-guided>
<script type="application/json">
{"form":"example","kicker":"PRESUPUESTO","question":"¿Cómo se estructura el presupuesto?","caption":"Cada reserva tiene un fin y un dueño.","steps":[{"label":"1 · Obras","title":"Costo tareas","caption":"Suma de obras.","blocks":[{"kind":"cards","focus":0,"tone":"blue","cards":[{"label":"Obras","value":"Salas","note":"900k"},{"label":"Riesgo","value":"Sin fondo","note":"Base","wrong":true}]},{"kind":"numbers","focusList":[0],"tone":"blue","values":[{"label":"Costo","value":"900k"},{"label":"Riesgo","value":"0"}]}]},{"label":"2 · Contingencia","title":"Línea base","caption":"Suma riesgos.","blocks":[{"kind":"cards","focus":0,"tone":"green","cards":[{"label":"Riesgo","value":"Lluvias","note":"50k"},{"label":"Mando","value":"Director","note":"Base"}]},{"kind":"numbers","focusList":[0],"tone":"green","values":[{"label":"Línea base","value":"950k","old":"900k"},{"label":"Mando","value":"PM"}]}]},{"label":"3 · Gestión","title":"Gestión","caption":"Fondo de crisis.","blocks":[{"kind":"cards","focus":0,"tone":"blue","cards":[{"label":"Crisis","value":"Imprevisto","note":"50k"},{"label":"Mando","value":"Dirección","note":"Fuera"}]},{"kind":"numbers","focusList":[0],"tone":"blue","values":[{"label":"Gestión","value":"50k"},{"label":"Autoriza","value":"Patrón"}]}]},{"label":"4 · Total","title":"Total","caption":"Base y gestión.","blocks":[{"kind":"cards","focus":0,"tone":"green","cards":[{"label":"Base","value":"950k","note":"PM"},{"label":"Gestión","value":"50k","note":"Dirección"}]},{"kind":"numbers","focusList":[0],"tone":"green","values":[{"label":"Total","value":"1M","old":"950k"},{"label":"Estado","value":"100%"}]}]}]}
</script>
</lk-guided>
