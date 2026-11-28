(() => {
  "use strict";
  const app = document.getElementById("app");
  // The parent cannot inspect this cross-origin document's scroll position.
  let scrollAnchor = window.scrollY;
  let scrollDirection = "";
  let scrollPending = false;
  let lastHeight = window.innerHeight;
  window.addEventListener("scroll", () => {
    if (scrollPending) return;
    scrollPending = true;
    requestAnimationFrame(() => {
      scrollPending = false;
      // The parent hides its bar by growing this frame, which fires a scroll of its
      // own: reporting it would hide the bar, grow the frame, and flap forever.
      if (window.innerHeight !== lastHeight) {
        lastHeight = window.innerHeight;
        scrollAnchor = window.scrollY;
        return;
      }
      const y = window.scrollY;
      if (y > 0 && Math.abs(y - scrollAnchor) < 24) return;
      const direction = y <= 0 || y < scrollAnchor ? "up" : "down";
      scrollAnchor = y;
      if (direction === scrollDirection) return;
      scrollDirection = direction;
      window.parent.postMessage({ type: "learning:scroll", direction }, "*");
    });
  }, { passive: true });
  const CONFIDENCE = { seguro: "seguro", dudo: "dudo", adivine: "adiviné" };
  // «No sé» already says how sure the learner is: it asks for no confidence.
  const dontKnow = (text) => /^no se\.?$/i.test(String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").trim());
  // The text column of a 320 px phone: a graphic this narrow is never squeezed.
  const PHONE_COLUMN = 280;
  let data;
  try {
    data = JSON.parse(document.getElementById("view-data").textContent);
  } catch {
    app.textContent = "No se pudieron cargar los datos. Recarga la página.";
    return;
  }
  // #276: an inline checkpoint carries no key, so the kit answers it through the bridge, as the mini-quiz does.
  window.LEARNING_BRIDGE = {
    submitUrl: data.submitUrl,
    topic: data.topic,
    ...(data.part ? { part: data.part } : {}),
    ...(data.note ? { note: data.note } : {}),
  };
  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const link = (text, href) => {
    const node = element("a", text);
    node.href = href;
    return node;
  };
  const CALIBRATION = { aligned: "alineado", overconfident: "sobreconfiado", underconfident: "subconfiado" };
  const drawOpenKnowledge = (field, feedback) => {
    if (!feedback?.teaching && !feedback?.concepts && !feedback?.confidence) return;
    const box = element("div", undefined, "lk-open-knowledge");
    if (feedback.concepts && Object.keys(feedback.concepts).length) {
      box.append(element("p", Object.entries(feedback.concepts).map(([code, state]) => `${code}: ${state}`).join(" · "), "lk-open-states"));
    }
    if (feedback.teaching) {
      const t = feedback.teaching;
      box.append(element("p", [t.errorType && `Dificultad: ${t.errorType}`, t.action && `Acción: ${t.action}`].filter(Boolean).join(" · "), "lk-open-action"));
      if (t.rationale) box.append(element("p", t.rationale, "lk-open-rationale"));
    }
    if (feedback.confidence) box.append(element("p", `Confianza: ${feedback.confidence}${CALIBRATION[feedback.calibration] ? ` · ${CALIBRATION[feedback.calibration]}` : ""}`, "lk-open-calibration"));
    field.append(box);
  };
  // Wide reading mode lives in book.js: that script is the only one a hand-built
  // part page loads, so it is the only place where one definition reaches every
  // part. This file keeps the reader itself.
  const renderer = new marked.Renderer();
  const renderCode = renderer.code;
  renderer.code = function (token) {
    if (token.lang?.trim().toLowerCase() === "svg" && /^\s*<svg[\s>][\s\S]*<\/svg>\s*$/i.test(token.text)) {
      return token.text;
    }
    return renderCode.call(this, token);
  };
  // #392: the tutor writes formulas inline in prose (`\(S_t\)`, `\[ … \]`,
  // `$$ … $$`). marked eats the backslash of `\(`, so a formula written in prose
  // cannot survive to the DOM as written. Each one is lifted to a token before the
  // markdown is parsed and put back afterwards as KaTeX, in the prose text nodes
  // only: code, Mermaid, script, style, textarea and the kit's own steps keep
  // their words. A single `$` is money and stays.
  const PROSE_MATH = /LKPROSEMATH([DS])(\d+)LKEND/g;
  const proseMath = (text) => {
    const blocks = [];
    const token = (display, tex) => {
      const at = blocks.length;
      blocks.push({ display, tex });
      return `LKPROSEMATH${display ? "D" : "S"}${at}LKEND`;
    };
    const close = (from, mark) => {
      const end = text.indexOf(mark, from);
      return end === -1 ? null : { end, tex: text.slice(from, end).trim() };
    };
    let out = "";
    let i = 0;
    let fence = "";
    while (i < text.length) {
      // A fence opens or closes on a line of its own; everything between is code.
      if (i === 0 || text[i - 1] === "\n") {
        const end = text.indexOf("\n", i);
        const line = text.slice(i, end === -1 ? text.length : end);
        const open = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
        if ((open && !fence) || (fence && /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.test(line))) {
          fence = fence ? "" : open[1];
          out += line;
          i += line.length;
          continue;
        }
        // Four indented spaces are an indented code block, not prose either.
        if (!fence && /^( {4}|\t)/.test(line)) {
          out += line;
          i += line.length;
          continue;
        }
      }
      if (fence) { out += text[i]; i += 1; continue; }
      // A raw HTML block written in the note is not prose either: a kit payload's
      // JSON and a hand-written <code> keep their words, delimiters included.
      const raw = /^<(script|style|pre|code)\b[^>]*>/i.exec(text.slice(i));
      if (raw) {
        const close = `</${raw[1]}>`.toLowerCase();
        const end = text.toLowerCase().indexOf(close, i + raw[0].length);
        const stop = end === -1 ? text.length : end + close.length;
        out += text.slice(i, stop);
        i = stop;
        continue;
      }
      if (text[i] === "`") {
        // An inline code span pairs with a run of the same length.
        const run = /^`+/.exec(text.slice(i))[0];
        const end = text.indexOf(run, i + run.length);
        const stop = end === -1 ? text.length : end + run.length;
        out += text.slice(i, stop);
        i = stop;
        continue;
      }
      if (text[i] === "\\" && (text[i + 1] === "(" || text[i + 1] === "[")) {
        const display = text[i + 1] === "[";
        const hit = close(i + 2, display ? "\\]" : "\\)");
        if (hit && hit.tex) {
          out += token(display, hit.tex);
          i = hit.end + 2;
          continue;
        }
      }
      if (text.startsWith("$$", i)) {
        const hit = close(i + 2, "$$");
        if (hit && hit.tex) {
          out += token(true, hit.tex);
          i = hit.end + 2;
          continue;
        }
      }
      out += text[i];
      i += 1;
    }
    return { text: out, blocks };
  };
  // Where a formula may never be lifted: code, diagrams, inert payloads and the kit's steps.
  const MATH_SKIP = "code, pre, .mermaid, script, style, textarea, .katex, lk-math";
  const mathHost = (node) => {
    if (node.parentElement?.closest(MATH_SKIP)) return true;
    for (let el = node.parentElement; el; el = el.parentElement) {
      if (el.tagName.startsWith("LK-")) return true;
    }
    return false;
  };
  // The kit loads one pinned KaTeX for `<lk-math>`; prose reuses that loader and its SRI.
  const katexOnce = () => {
    if (globalThis.katex) return Promise.resolve(globalThis.katex);
    if (globalThis.lkQuestion?.katex) return globalThis.lkQuestion.katex();
    return Promise.reject(new Error("katex unavailable"));
  };
  const formulaNode = (block, katex) => {
    const source = `${block.display ? "\\[" : "\\("}${block.tex}${block.display ? "\\]" : "\\)"}`;
    if (!katex) return document.createTextNode(source);
    const host = element(block.display ? "div" : "span", undefined, block.display ? "math-display" : "math-inline");
    try {
      katex.render(block.tex, host, { displayMode: block.display, throwOnError: false });
    } catch {
      return document.createTextNode(source);
    }
    return host;
  };
  const drawFormulas = (node, blocks, katex) => {
    const carriers = [];
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      PROSE_MATH.lastIndex = 0;
      if (PROSE_MATH.test(text.data) && !mathHost(text)) carriers.push(text);
    }
    for (const carrier of carriers) {
      const fragment = document.createDocumentFragment();
      let end = 0;
      // matchAll starts at the regex's lastIndex, so it is cleared before each carrier.
      PROSE_MATH.lastIndex = 0;
      for (const match of carrier.data.matchAll(PROSE_MATH)) {
        fragment.append(document.createTextNode(carrier.data.slice(end, match.index)));
        fragment.append(formulaNode(blocks[Number(match[2])], katex));
        end = match.index + match[0].length;
      }
      fragment.append(document.createTextNode(carrier.data.slice(end)));
      carrier.replaceWith(fragment);
    }
  };
  const renderFormulas = (node, blocks) => {
    if (!blocks.length) return;
    katexOnce().then(
      (katex) => drawFormulas(node, blocks, katex),
      () => drawFormulas(node, blocks, null),
    );
  };
  const markdown = (text, inline = false) => {
    const node = element(inline ? "span" : "div");
    const math = globalThis.lkMath?.extract(text) ?? { text, blocks: [] };
    const prose = proseMath(math.text);
    // The kit vocabulary written inside a note IS the lesson: walkthrough decks and
    // their JSON payload scripts must survive marked + DOMPurify, then kit.js (loaded
    // in the page head) upgrades them on connect. Diagrams come written as inline
    // SVG or svg fences, which need the svg profile; nothing a note writes may load from outside
    // the document, so image, use and foreignObject stay out.
    const clean = DOMPurify.sanitize(inline ? marked.parseInline(prose.text) : marked.parse(prose.text, { renderer }), {
      USE_PROFILES: { html: true, svg: true },
      ADD_TAGS: ["video", "audio", "source", "details", "summary", "script",
        "lk-quick-quiz",
        "lk-walkthrough", "lk-story", "lk-callout", "lk-quiz", "lk-widget", "lk-diagram", "lk-scene", "lk-figure", "lk-cards", "lk-memory", "lk-tables", "lk-venn", "lk-tree", "lk-explorer", "lk-math", "lk-steps", "lk-ask", "lk-step",
        "lk-stage", "lk-codestep", "lk-tablestep", "lk-guided", "lk-lanes"],
      ADD_ATTR: ["controls", "preload", "type", "title", "point", "categoria", "tag"],
      FORBID_TAGS: ["foreignObject", "image", "use"],
    });
    // The sanitizer has already spoken; parsing the result in an inert document
    // keeps the page from ever handing note text straight to innerHTML.
    node.append(...new DOMParser().parseFromString(clean, "text/html").body.childNodes);
    // A diagram drawn for a desktop canvas shrinks its words with it on a phone:
    // its box keeps the authored width (the width attribute, else the viewBox)
    // so CSS can hold a legible scale and scroll.
    const insideKit = (svg) => {
      for (let el = svg.parentElement; el && el !== node; el = el.parentElement) if (el.tagName.startsWith("LK-")) return true;
      return false;
    };
    for (const svg of node.querySelectorAll("svg[viewBox]")) {
      const given = svg.getAttribute("width")?.trim() ?? "";
      const width = /^\d+(\.\d+)?(px)?$/.test(given) ? parseFloat(given) : svg.viewBox.baseVal?.width;
      // Nested SVGs and kit components lay themselves out, and a graphic that
      // fits the narrowest phone column (an icon in a sentence) needs no box.
      if (!width || width <= PHONE_COLUMN || svg.parentElement.closest("svg") || insideKit(svg)) continue;
      const box = element("div", undefined, "diagram");
      box.style.setProperty("--diagram-width", `${width}px`);
      svg.replaceWith(box);
      box.append(svg);
    }
    globalThis.lkMath?.render(node, math.blocks);
    renderFormulas(node, prose.blocks);
    return node;
  };
  // A question's own words (stem, options, exercise statements) go through the shared renderer: code and formulas
  // are drawn as code and math, and nothing a question says becomes markup (#332). Without the renderer the words
  // stay plain text, as the kit draws them.
  const drawnText = (text, inline = false) => {
    const node = element(inline ? "span" : "div");
    if (globalThis.lkQuestion) globalThis.lkQuestion.render(node, text ?? "");
    else node.append(text ?? "");
    return node;
  };
  const status = () => {
    const node = element("p");
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    return node;
  };
  // A code answer (#334) is a code field, drawn and behaved by the shared kit; any other answer stays a plain box.
  const textarea = (parent, title, code = false) => {
    const label = element("label", title, "text-field");
    const input = element("textarea");
    input.rows = 3;
    input.maxLength = 8000;
    if (code) globalThis.lkCodeField?.enhance(input);
    label.append(input);
    parent.append(label);
    return input;
  };
  // A part saved for reading with no connection keeps everything to read and
  // nothing that reaches the tutor: what would be sent says it needs a connection.
  const AWAY = "Necesita conexión: envíalo cuando vuelvas a estar en línea.";
  const away = (button, message) => {
    if (!data.offline) return;
    button.disabled = true;
    message.textContent = AWAY;
  };
  const post = async (payload) => {
    if (data.offline) throw new Error(AWAY);
    const response = await fetch(data.submitUrl, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    });
    const result = await response.json();
    // The bridge says what happened, including when reloading is worth it: the page adds nothing.
    if (!response.ok) throw new Error(result.error || "No se pudo enviar.");
    // A 202 only accepts the work: the verdict will arrive later from the topic's task, so
    // callers must not draw results from this body. The free topic's 200 body is unchanged.
    return response.status === 202 ? { ...result, queued: true } : result;
  };
  function decorate(root) {
    root.querySelectorAll("blockquote").forEach((quote) => {
      const first = quote.firstElementChild;
      if (!first || first.tagName !== "P") return;
      const match = /^\[!([\w-]+)\]([+-])?[ \t]*([^\n]*)(?:\n|$)/.exec(first.textContent);
      if (!match) return;
      const box = element(match[2] ? "details" : "aside", undefined, "callout");
      box.dataset.type = match[1].toLowerCase();
      if (match[2] === "+") box.open = true;
      box.append(element(match[2] ? "summary" : "div", match[3].trim() || match[1], "callout-title"));
      // Remove the marker without flattening the remaining rich text.
      let remaining = match[0].length;
      const walker = document.createTreeWalker(first, NodeFilter.SHOW_TEXT);
      while (remaining > 0 && walker.nextNode()) {
        const text = walker.currentNode;
        const count = Math.min(remaining, text.length);
        text.deleteData(0, count);
        remaining -= count;
      }
      if (!first.textContent.trim()) first.remove();
      box.append(...quote.childNodes);
      quote.replaceWith(box);
    });
    root.querySelectorAll("h2").forEach((heading) => {
      const first = heading.firstChild;
      const match = first?.nodeType === Node.TEXT_NODE && /^(\d+)\.\s+/.exec(first.textContent);
      if (!match) return;
      first.deleteData(0, match[0].length);
      heading.prepend(element("span", `${match[1]}.`, "section-number"));
    });
    root.querySelectorAll("li").forEach((item) => {
      if (/^T\d+\b/.test(item.textContent.trim())) item.classList.add("study-step");
    });
    root.querySelectorAll("p").forEach((paragraph) => {
      if (paragraph.textContent.includes("≠")) paragraph.classList.add("distinction");
      if (/Entrada\s*[➔→]/i.test(paragraph.textContent) && /Salida/i.test(paragraph.textContent)) paragraph.classList.add("ipo-summary");
    });
    root.querySelectorAll("li, h2, h3").forEach((item) => {
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      const first = walker.nextNode();
      const match = first && /^(\s*)(T\d+)\b/.exec(first.data);
      if (!match) return;
      first.splitText(match[0].length);
      first.replaceWith(document.createTextNode(match[1]), element("span", match[2], "step-label"));
    });
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const markers = [];
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!text.parentElement.closest("pre, code") && /◄──\s*(NUEVO|BLOQUEO)/.test(text.data)) markers.push(text);
    }
    markers.forEach((text) => {
      const fragment = document.createDocumentFragment();
      let end = 0;
      for (const match of text.data.matchAll(/◄──\s*(NUEVO|BLOQUEO)/g)) {
        fragment.append(document.createTextNode(text.data.slice(end, match.index)), element("strong", match[0], match[1] === "NUEVO" ? "marker-new" : "marker-block"));
        end = match.index + match[0].length;
      }
      fragment.append(document.createTextNode(text.data.slice(end)));
      text.replaceWith(fragment);
    });
    const nodes = [...root.querySelectorAll("code.language-mermaid")].map((code) => {
      const diagram = element("div", code.textContent, "mermaid");
      code.parentElement.replaceWith(diagram);
      return diagram;
    });
    if (nodes.length) {
      // The kit owns the Mermaid palette, including the night paper; the theme
      // script is loaded before this one, so it reads the paper the reader chose.
      LkMermaidTheme.initialize();
      mermaid.run({ nodes }).catch(() => {
        root.append(element("p", "No se pudo dibujar un diagrama.", "error"));
      });
    }
  }
  function showResult(parent, result, question) {
    const line = element("div", undefined, result.ok ? "correct result" : "error result");
    line.append(element("strong", `${result.ok ? "✔ Correcta" : "✘ Incorrecta"} — elegiste ${result.chosen}`));
    if (!result.ok) {
      line.append(element("span", ` · la correcta es ${result.correct}: `), drawnText(question.options[result.correct] || "", true));
    }
    parent.append(line);
  }
  function showScore(parent, score, saved) {
    const [points, total] = score.split("/").map(Number);
    const banner = element("div", undefined, "reward");
    banner.append(element("strong", `Puntaje ${score} — ${total ? Math.round(points / total * 100) : 0} %`));
    if (saved) banner.append(element("p", `Enviado al chat de Pi y guardado en ${saved}`));
    parent.append(banner);
  }
  function quiz() {
    if (!data.quiz) return;
    const diagnosis = data.kind === "diagnosis";
    const final = data.kind === "final";
    const section = element("section", undefined, diagnosis ? "diagnosis" : undefined);
    if (diagnosis) {
      section.append(
        element("p", "Antes de empezar · Diagnóstico", "part-kicker"),
        element("h1", "¿Qué sabes hasta ahora?"),
        element("p", "Responde con lo que sepas. Si no estás seguro, puedes elegir «No sé»: el tutor usará tus respuestas para adaptar el recorrido.")
      );
    } else if (!final) section.append(element("h2", "Mini-quiz"));
    const form = element("form");
    form.noValidate = true;
    const recorded = new Map((data.answered || []).map((result) => [result.id, result]));
    const pending = [];
    const groups = new Map();
    for (const [index, question] of data.quiz.questions.entries()) {
      let container = form;
      if (diagnosis) {
        const round = question.round ?? 1;
        if (!groups.has(round)) {
          const group = element("section");
          group.append(element("h3", `Ronda ${round}`));
          groups.set(round, group);
          form.append(group);
        }
        container = groups.get(round);
      }
      const field = element("fieldset", undefined, "quiz-question");
      const legend = element("legend");
      if (diagnosis) legend.append(document.createTextNode(`${index + 1}. `));
      legend.append(drawnText(question.enunciado, true));
      field.append(legend);
      if (typeof question.pieza?.contenido === "string") {
        // A code, output or formula pieza is drawn by the renderer; the visual pieces keep their markdown drawing.
        const piece = element("div");
        if (globalThis.lkQuestion?.pieza(piece, question.pieza)) field.append(piece);
        else field.append(markdown(question.pieza.contenido));
      }
      const result = recorded.get(question.id);
      const open = Boolean(question.open);
      const feedback = open ? (data.openFeedback || []).find((item) => item.id === question.id) : undefined;
      const readonly = Boolean(result) || Boolean(feedback) || (!diagnosis && Array.isArray(data.answered));
      const choices = [];
      // The options come in the order the bridge served them: the learner's own order (#272).
      for (const letter of open ? [] : Object.keys(question.options)) {
        const label = element("label", undefined, "option");
        const radio = element("input");
        radio.type = "radio";
        radio.name = `question-${index}`;
        radio.value = letter;
        radio.disabled = readonly;
        radio.checked = result?.chosen === letter;
        label.append(radio, element("strong", letter), drawnText(question.options[letter], true));
        field.append(label);
        choices.push(radio);
      }
      if (result) {
        if (result.razonamiento) field.append(element("p", `Cómo lo pensé: ${result.razonamiento}`, "muted"));
        else {
          if (result.entendi) field.append(element("p", `Entendiste: ${result.entendi}`, "muted"));
          if (result.porque) field.append(element("p", `Por qué: ${result.porque}`, "muted"));
        }
        if (CONFIDENCE[result.confianza]) field.append(element("p", `Confianza: ${CONFIDENCE[result.confianza]}`, "muted"));
        showResult(field, result, question);
      }
      if (feedback) {
        if (globalThis.lkQuestion?.feedback) globalThis.lkQuestion.feedback(field, feedback);
        else field.append(element("p", `Veredicto: ${feedback.verdict}. ${feedback.next}`, "muted"));
        drawOpenKnowledge(field, feedback);
      }
      if (!readonly) {
        let textInput, codeInput, explanationInput, noButton;
        if (open) {
          if (question.open.kind === "code") {
            codeInput = textarea(field, "Tu código", true);
            explanationInput = textarea(field, "Explica tu código con tus palabras");
          } else textInput = textarea(field, "Tu respuesta desarrollada");
          noButton = element("button", "No sé todavía", "no-evidence");
          noButton.type = "button";
          noButton.setAttribute("aria-pressed", "false");
          field.append(noButton);
        } else {
          const thought = window.learningThoughtField(`question-${index}`, index, data);
          field.append(thought);
          textInput = thought.querySelector("textarea");
          if (globalThis.lkCodeField?.isCode(question)) globalThis.lkCodeField.enhance(textInput);
        }
        // The three radios answer one question, so the question names the group:
        // a bare span beside them left the group unnamed for a screen reader.
        const confidence = element("div", undefined, "confidence");
        confidence.setAttribute("role", "radiogroup");
        confidence.setAttribute("aria-label", "¿Qué tan seguro estás?");
        confidence.append(element("span", "¿Qué tan seguro estás?"));
        const sure = Object.entries(CONFIDENCE).map(([value, text]) => {
          const label = element("label");
          const radio = element("input");
          radio.type = "radio";
          radio.name = `confidence-${index}`;
          radio.value = value;
          label.append(radio, element("span", text[0].toUpperCase() + text.slice(1)));
          confidence.append(label);
          return radio;
        });
        field.append(confidence);
        const item = { question, field, choices, razonamiento: textInput, codeInput, explanationInput, sure, skipsConfidence: false, open, noEvidence: false, noButton };
        if (noButton) noButton.addEventListener("click", () => {
          item.noEvidence = !item.noEvidence;
          noButton.setAttribute("aria-pressed", String(item.noEvidence));
          for (const input of [codeInput, explanationInput, textInput]) {
            if (!input) continue;
            input.disabled = item.noEvidence;
            input.parentElement.classList.toggle("open-hidden", item.noEvidence);
          }
        });
        for (const radio of choices) {
          radio.addEventListener("change", () => {
            item.skipsConfidence = dontKnow(question.options[radio.value]);
            confidence.style.display = item.skipsConfidence ? "none" : "";
            if (item.skipsConfidence) sure.forEach((input) => { input.checked = false; });
          });
        }
        pending.push(item);
      }
      container.append(field);
    }
    const submitted = !diagnosis && Array.isArray(data.answered);
    const exercises = (data.quiz.exercises || []).map((exercise, index) => {
      const box = element("fieldset", undefined, "quiz-question exercise-box");
      const legend = element("legend");
      legend.append(document.createTextNode(`${index + 1}. `), drawnText(exercise.enunciado, true));
      box.append(legend);
      if (exercise.entregable) box.append(element("p", `Entregable: ${exercise.entregable}`, "exercise-deliverable"));
      const input = textarea(box, "Tu respuesta (opcional)", globalThis.lkCodeField?.isCode(exercise));
      input.value = data.answeredExercises?.[exercise.id] || "";
      input.disabled = submitted;
      form.append(box);
      return { id: exercise.id, box, input };
    });
    const revealExerciseSolutions = (solutions) => {
      for (const exercise of exercises) {
        const solution = solutions?.[exercise.id];
        if (typeof solution !== "string") continue;
        const panel = element("div", undefined, "exercise-solution");
        panel.append(element("strong", "Solución"), markdown(solution));
        exercise.box.append(panel);
      }
    };
    revealExerciseSolutions(Object.fromEntries((data.quiz.exercises || []).flatMap((exercise) =>
      typeof exercise.solucion === "string" ? [[exercise.id, exercise.solucion]] : [])));
    if (recorded.size) showScore(form, `${[...recorded.values()].filter((r) => r.ok).length}/${recorded.size}`);
    if (pending.length) {
      // #415: the own-words block is the answer that most needs dictation, so it is drawn by the
      // same thought field as the questions. Only its box is read, under the same key and cap.
      const ownField = !diagnosis && !final && window.learningThoughtField("own-words", 0, data);
      const ownWords = ownField && ownField.querySelector("textarea");
      if (ownField) {
        // The kit worded this field for a question, but the block is the learner's own summary.
        const label = ownField.querySelector(".lk-thought-label");
        if (label) label.textContent = "Vuelco con tus palabras (opcional)";
        ownWords.placeholder = "";
        ownWords.maxLength = 8000;
        ownField.querySelector("button.lk-mic")?.setAttribute("aria-label", "Dictar el vuelco con tus palabras");
        form.append(ownField);
      }
      const button = element("button", "Enviar al tutor");
      button.type = "submit";
      const message = status();
      form.append(button, message);
      away(button, message);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const openItems = pending.filter((item) => item.open);
        if (openItems.length && openItems.length !== data.quiz.questions.length) {
          message.className = "error";
          message.textContent = "Este quiz no mezcla preguntas desarrolladas con opciones.";
          return;
        }
        let payload;
        if (openItems.length) {
          const openAnswers = {};
          for (const item of openItems) {
            const confidence = item.sure.find((input) => input.checked)?.value;
            const core = { kind: item.question.open.kind, ...(confidence ? { confidence } : {}) };
            if (item.noEvidence) {
              openAnswers[item.question.id] = { ...core, noEvidence: true };
              continue;
            }
            if (item.question.open.kind === "code") {
              const code = item.codeInput.value.trim();
              const explanation = item.explanationInput.value.trim();
              if (!code || !explanation) {
                message.className = "error";
                message.textContent = "Escribe el código y explica tu código antes de enviar.";
                (code ? item.explanationInput : item.codeInput).focus();
                return;
              }
              openAnswers[item.question.id] = { ...core, code, explanation };
            } else {
              const text = item.razonamiento.value.trim();
              if (!text) {
                message.className = "error";
                message.textContent = "Desarrolla tu respuesta o marca «No sé todavía».";
                item.razonamiento.focus();
                return;
              }
              openAnswers[item.question.id] = { ...core, text };
            }
          }
          payload = { kind: final ? "final" : diagnosis ? "diagnosis" : "mini-quiz", topic: data.topic, ...(diagnosis ? {} : { part: data.part }), openAnswers };
        } else {
          const missing = pending.find((item) => !item.choices.some((input) => input.checked));
          if (missing) {
            message.className = "error";
            message.textContent = "Responde todas las preguntas antes de enviar.";
            missing.choices[0]?.focus();
            return;
          }
          const unsure = pending.find((item) => !item.skipsConfidence && !item.sure.some((input) => input.checked));
          if (unsure) {
            message.className = "error";
            message.textContent = "Indica en cada pregunta qué tan seguro estás: seguro, dudo o adiviné.";
            unsure.sure[0].focus();
            return;
          }
          const answers = Object.fromEntries(pending.map((item) => [item.question.id, item.choices.find((input) => input.checked).value]));
          const reasoning = Object.fromEntries(
            pending.map((item) => [
              item.question.id,
              item.skipsConfidence
                ? { razonamiento: item.razonamiento.value.trim() }
                : { razonamiento: item.razonamiento.value.trim(), confianza: item.sure.find((input) => input.checked).value },
            ]),
          );
          payload = { kind: final ? "final" : diagnosis ? "diagnosis" : "mini-quiz", topic: data.topic, answers, reasoning };
          if (!diagnosis) {
            payload.part = data.part;
            if (ownWords.value.trim()) payload.ownWords = ownWords.value.trim();
            const exerciseAnswers = Object.fromEntries(exercises.filter(({ input }) => input.value.trim()).map(({ id, input }) => [id, input.value.trim()]));
            if (Object.keys(exerciseAnswers).length) payload.exercises = exerciseAnswers;
          }
        }
        button.disabled = true;
        message.textContent = "Enviando…";
        try {
          const response = await post(payload);
          if (response.queued) {
            form.querySelectorAll("input, textarea, button").forEach((input) => { input.disabled = true; });
            message.textContent = "En cola…";
            return;
          }
          if (response.open) {
            for (const feedback of response.openFeedback || []) {
              const item = pending.find((entry) => entry.question.id === feedback.id);
              if (!item) continue;
              if (globalThis.lkQuestion?.feedback) globalThis.lkQuestion.feedback(item.field, feedback);
              else item.field.append(element("p", `Veredicto: ${feedback.verdict}`, "muted"));
              drawOpenKnowledge(item.field, feedback);
            }
          } else {
            response.results.forEach((result) => {
              const item = pending.find((entry) => entry.question.id === result.id);
              if (item) showResult(item.field, result, item.question);
            });
            showScore(section, response.score, response.saved);
          }
          form.querySelectorAll("input, textarea, button").forEach((input) => { input.disabled = true; });
          revealExerciseSolutions(response.exerciseSolutions || {});
          message.textContent = "";
          notifyStudio(payload, response, (id) => data.quiz.questions.find((question) => question.id === id));
        } catch (error) {
          message.className = "error";
          message.textContent = error.message;
          button.disabled = false;
        }
      });
    }
    section.append(form);
    app.append(section);
    decorate(section);
    verdicts();
  }
  // Inside the studio the page is a frame: the studio takes the learner to the results
  // and shows the tutor reading them. The bridge's frame-ancestors limit who can listen.
  function notifyStudio(payload, response, questionById) {
    if (window.parent === window) return;
    const results = response.results.map((result) => {
      const question = questionById(result.id) || { enunciado: "", options: {} };
      if (response.open) return { id: result.id, enunciado: question.enunciado, verdict: result.verdict };
      return {
        id: result.id, enunciado: question.enunciado, chosen: result.chosen, chosenText: question.options[result.chosen] ?? "",
        correct: result.correct, correctText: question.options[result.correct] ?? "", ok: result.ok,
      };
    });
    const message = { type: "learning:submitted", kind: payload.kind, topic: payload.topic, ...(payload.part ? { part: payload.part } : {}), ...(response.open ? { open: true, openFeedback: response.openFeedback || [] } : { score: response.score }), results };
    window.parent.postMessage(message, "*");
  }
  function verdicts() {
    if (!data.verdicts?.length) return;
    const labels = { claro: "✔ Claro", dudoso: "◐ Dudoso", laguna: "✘ Laguna" };
    const panel = element("section", undefined, "verdicts");
    panel.append(element("h2", "Diagnóstico por concepto"));
    for (const v of data.verdicts) {
      const row = element("div", undefined, `verdict verdict-${v.estado}`);
      row.append(element("strong", `${labels[v.estado] || v.estado} · ${v.codigo}`), element("span", ` (pregunta ${v.pregunta})`, "muted"));
      row.append(element("p", `«${v.evidencia}»`));
      panel.append(row);
    }
    app.append(panel);
  }
  function exerciseLinks() {
    if (!data.exercises?.length) return;
    const section = element("section");
    section.append(element("h2", "Ejercicios de código"));
    for (const ex of data.exercises) {
      const row = element("p");
      row.append(link(ex.titulo, data.topicBase + "codigo/" + encodeURIComponent(ex.id)), element("span", ` · ${ex.lenguaje} · Mejor: ${ex.mejor || "sin entregas"}`));
      if (ex.error) row.append(element("span", " · Ejercicio no disponible", "error"));
      else if (ex.ejecutable === false && ex.aviso) row.append(element("span", " · no se puede ejecutar aquí", "muted"));
      section.append(row);
    }
    app.append(section);
  }

  /**
   * #348: a quiet line of languages that can run here, with the exact install command behind a
   * disclosure. It is painted from cached page data and refreshed from /api/runners as the page
   * loads, so neither the reader nor the studio ever waits on Docker to draw the exercise.
   */
  let runnersBox;
  /** El comando corto que se copia: `docker pull repo:tag`, sin el digest fijado. */
  function shortPull(item) {
    const full = String(item.pull ?? `docker pull ${item.image ?? ""}`).trim();
    return full.replace(/@sha256:[0-9a-f]+/i, "");
  }

  const RUNNERS_OPEN = "learning.runners-open";
  function rememberedOpen() {
    try { return sessionStorage.getItem(RUNNERS_OPEN) === "1"; } catch { return false; }
  }
  function rememberOpen(open) {
    try { sessionStorage.setItem(RUNNERS_OPEN, open ? "1" : "0"); } catch { /* sin sesión: queda cerrada */ }
  }

  function paintRunners(list) {
    if (!runnersBox) return;
    runnersBox.replaceChildren();
    const languages = list?.languages ?? data.runners ?? [];
    const runnable = list?.runnable ?? data.runnable ?? [];
    // #348: la línea plegada lleva delante lo que sí corre aquí; la lista se abre a petición y
    // el navegador recuerda esa elección solo mientras dure la sesión.
    const queCorren = runnable.length ? runnable.join(", ") : "ninguno";
    if (!languages.length && !(list?.warnings ?? data.warnings ?? []).length) {
      runnersBox.append(element("p", `Ejecutables aquí: ${queCorren}`, "runners-now"));
      return;
    }
    const details = document.createElement("details");
    const summaryLine = element("summary", `Ejecutables aquí: ${queCorren} · ver lenguajes`);
    details.append(summaryLine);
    details.open = rememberedOpen();
    // El evento `toggle` llega en una tarea aparte: si la página se recarga justo después del clic, la
    // elección no llegaría a guardarse. El clic es sincrónico y guarda el estado que va a quedar.
    summaryLine.addEventListener("click", () => rememberOpen(!details.open));
    details.addEventListener("toggle", () => rememberOpen(details.open));
    const rows = element("ul", undefined, "runners-list");
    for (const item of languages) {
      // #350: only `present` claims availability, and only a confirmed `missing` image offers a
      // pull: with no Docker that action would fail for the same reason the probe did.
      const unknown = item.state === "unknown";
      const row = element("li", undefined, item.present ? "runner-yes" : unknown ? "runner-unknown" : "runner-no");
      row.append(element("strong", item.label ?? item.language), element("span", ` · ${item.size}`));
      if (item.present) row.append(element("span", " · disponible"));
      else {
        if (unknown) row.append(element("span", " · no se pudo comprobar"));
        const order = shortPull(item);
        const code = element("code", order);
        const copy = element("button", "Copiar", "secondary");
        copy.type = "button";
        copy.onclick = () => {
          void navigator.clipboard?.writeText(order).catch(() => undefined);
        };
        row.append(code, copy, element("span", `referencia fijada: ${item.image ?? ""}`, "runner-pin"));
        if (unknown) { rows.append(row); continue; }
        const state = element("span", item.state === "pulling" ? "Descargando…" : "", "runner-state");
        const ask = element("button", "Pedir al estudio que lo descargue", "secondary");
        ask.type = "button";
        ask.onclick = async () => {
          ask.disabled = true;
          state.textContent = "Descargando…";
          try {
            const response = await fetch(data.pullUrl, {
              method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify({ language: item.language, ...(data.topic ? { topic: data.topic } : {}) }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error);
            const query = new URLSearchParams({ language: item.language, ...(data.topic ? { topic: data.topic } : {}) });
            for (let i = 0; i < 120; i++) {
              const current = await (await fetch(`${data.pullUrl}?${query}`)).json();
              state.textContent = current.state === "pulling" ? "Descargando…" : current.message || "";
              if (current.state === "done") { await refreshRunners(); break; }
              if (["failed", "unknown"].includes(current.state)) break;
              await new Promise((resolve) => setTimeout(resolve, 1500));
            }
          } catch (error) { state.textContent = `No se pudo descargar: ${error.message}`; }
          finally { ask.disabled = false; }
        };
        row.append(state, ask);
      }
      rows.append(row);
    }
    details.append(rows);
    for (const warning of list?.warnings ?? data.warnings ?? []) details.append(element("p", warning, "runner-warning"));
    runnersBox.append(details);
  }

  async function refreshRunners() {
    if (!data.runnersUrl || !runnersBox) return;
    try {
      const response = await fetch(data.runnersUrl, { cache: "no-store" });
      if (response.ok) paintRunners(await response.json());
    } catch { /* the cached line stays: Docker is never a page error */ }
  }

  function runnerStrip() {
    runnersBox = element("section", undefined, "runners-strip");
    paintRunners();
    void refreshRunners();
    return runnersBox;
  }

  const AUDIO_STATE_LABEL = {
    preguntas: "Preguntas iniciales",
    evaluando: "Evaluando tus respuestas",
    sabido: "Bloque ya sabido: sin cápsula",
    "capsula-pendiente": "Cápsula pendiente",
    escuchar: "Escucha la cápsula y explica",
    corrigiendo: "Evaluando tu explicación",
    completado: "Completado",
  };
  const AUDIO_VERDICT_LABEL = { claro: "Claro", dudoso: "Dudoso", laguna: "Laguna", "sin-veredicto": "Sin veredicto" };

  function audioPage() {
    const root = element("section", undefined, "audio-session");
    app.append(root);
    const drafts = new Map();
    const fields = new Map();
    let painted = "";
    // A poll read before a submission must not paint over it: every accepted submission invalidates earlier reads.
    let accepted = 0;
    // Dictation writes into the field without an input event, so the field itself is read, never a copy of it.
    const said = (key) => fields.get(key)?.value ?? "";

    const thought = (key, label, hint, micLabel, index) => {
      const field = window.learningThoughtField(`audio-${index}`, index, data);
      field.querySelector(".lk-thought-label").textContent = label;
      field.querySelector(".lk-thought-hint").textContent = hint;
      field.querySelector(".lk-mic").setAttribute("aria-label", micLabel);
      const area = field.querySelector("textarea");
      area.placeholder = "Dilo con tus palabras.";
      area.value = drafts.get(key) ?? "";
      fields.set(key, area);
      return field;
    };

    /** A concept draws only the verdicts it has: nothing is announced before it is judged. */
    const conceptCard = (concept) => {
      const judged = [["previa", "Inicial"], ["explicacion", "Explicación"]].filter(([phase]) => concept[phase].estado !== "sin-veredicto");
      if (!judged.length) return null;
      const card = element("article", undefined, "concept-verdict");
      card.append(element("h4", concept.nombre));
      for (const [phase, label] of judged) {
        const value = concept[phase];
        card.append(element("p", `${label}: ${AUDIO_VERDICT_LABEL[value.estado] ?? value.estado}`, "audio-verdict-state"));
        if (value.evidencia) card.append(element("blockquote", `«${value.evidencia}»`));
        if (value.correccion) card.append(element("p", value.correccion));
      }
      return card;
    };

    const capsule = (block) => {
      if (!block.capsula.exists) {
        return element("p", "La cápsula todavía no está lista: el tutor la está produciendo.", "muted");
      }
      const section = element("section", undefined, "audio-capsule");
      const src = data.topicBase + block.capsula.name;
      const player = element("audio");
      player.controls = true;
      player.preload = "metadata";
      player.src = src;
      const download = link("Descargar cápsula", src);
      download.download = block.capsula.name;
      const transcript = element("details");
      transcript.append(element("summary", "Transcripción"));
      if (block.capsula.srtExists) {
        const file = link("Abrir transcripción", data.topicBase + block.capsula.srt);
        file.download = block.capsula.srt;
        transcript.append(file);
      } else transcript.append(element("p", "El tutor todavía no ha entregado la transcripción.", "muted"));
      section.append(player, download, transcript);
      return section;
    };

    const paint = (session) => {
      const signature = JSON.stringify(session);
      if (signature === painted) return;
      painted = signature;
      for (const [key, area] of fields) drafts.set(key, area.value);
      fields.clear();
      root.replaceChildren(element("p", session.titulo, "part-kicker"));
      const questions = [];
      for (const [index, block] of session.bloques.entries()) {
        const card = element("section", undefined, "audio-block-card");
        card.append(element("h2", block.titulo), element("p", `Estado: ${AUDIO_STATE_LABEL[block.estado] ?? block.estado}`, "audio-state"));
        if (block.estado === "preguntas") {
          for (const [number, question] of block.preguntas.entries()) {
            const stem = element("p");
            stem.append(drawnText(question.enunciado, true));
            card.append(stem, thought(`previa:${question.id}`, "Tu respuesta (dicta o escribe)", "Puedes dejarla vacía si no lo sabes.", `Dictar la respuesta ${question.id}`, `${index}-${number}`));
            questions.push(question.id);
          }
        } else if (block.estado === "evaluando") {
          card.append(element("p", "Evaluando tus respuestas iniciales: en cuanto el tutor escriba los veredictos, este bloque avanzará.", "muted"));
        } else if (block.estado === "sabido") {
          card.append(element("p", "Ya lo sabías: este bloque se salta la cápsula.", "muted"));
        } else if (block.estado === "capsula-pendiente") {
          card.append(element("p", "Tu cápsula está pendiente: el tutor la está preparando.", "muted"));
        }
        if (["escuchar", "corrigiendo", "completado"].includes(block.estado)) card.append(capsule(block));
        if (block.estado === "escuchar" && block.desarrollo) {
          // One open question per concept, each with its own dictation field and one submit for the block.
          const section = element("section", undefined, "audio-desarrollo");
          const keys = block.desarrollo.map((question) => `desarrollo:${block.id}:${question.id}`);
          for (const [number, question] of block.desarrollo.entries()) {
            const box = element("div", undefined, "audio-desarrollo-question");
            box.append(drawnText(question.enunciado, true));
            box.append(thought(keys[number], "Tu respuesta (dicta o escribe)", "Responde con tus palabras, en varias frases.", `Dictar la respuesta a la pregunta ${number + 1}`, `desarrollo-${index}-${number}`));
            section.append(box);
          }
          const send = element("button", "Enviar desarrollo al tutor");
          send.type = "button";
          const message = status();
          send.onclick = async () => {
            send.disabled = true;
            message.className = "";
            try {
              const answers = Object.fromEntries(block.desarrollo.map((question, number) => [question.id, said(keys[number])]));
              const result = await post({ kind: "audio-desarrollo", topic: "audios", note: data.note, block: block.id, answers });
              message.textContent = result.queued ? "En cola…" : "Preguntas de desarrollo enviadas al tutor.";
              await settled();
            } catch (error) {
              message.className = "error";
              message.textContent = error.message;
            } finally { send.disabled = false; }
          };
          away(send, message);
          section.append(send, message);
          card.append(section);
        } else if (block.estado === "escuchar") {
          card.append(element("p", block.consigna, "audio-consigna"));
          card.append(thought(`explicacion:${block.id}`, "Tu explicación (dicta o escribe)", "El tutor te corrige concepto por concepto.", `Dictar la explicación de ${block.titulo}`, `explicacion-${index}`));
          const send = element("button", "Enviar explicación al tutor");
          send.type = "button";
          const message = status();
          send.onclick = async () => {
            send.disabled = true;
            message.className = "";
            try {
              const result = await post({ kind: "audio-explicacion", topic: "audios", note: data.note, block: block.id, text: said(`explicacion:${block.id}`) });
              message.textContent = result.queued ? "En cola…" : "Explicación enviada al tutor.";
              await settled();
            } catch (error) {
              message.className = "error";
              message.textContent = error.message;
            } finally { send.disabled = false; }
          };
          away(send, message);
          card.append(send, message);
        } else if (block.estado === "corrigiendo") {
          card.append(element("p", "Evaluando tu explicación: los veredictos aparecen aquí en cuanto lleguen.", "muted"));
        }
        const cards = block.conceptos.map(conceptCard).filter(Boolean);
        if (cards.length) {
          const verdicts = element("section", undefined, "audio-verdicts");
          verdicts.append(element("h3", "Veredictos"), ...cards);
          card.append(verdicts);
        }
        root.append(card);
      }
      if (questions.length) {
        const form = element("form", undefined, "audio-previas-form");
        form.append(element("h2", "Preguntas iniciales"));
        const send = element("button", "Enviar respuestas al tutor");
        send.type = "submit";
        const message = status();
        form.append(send, message);
        away(send, message);
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          send.disabled = true;
          message.className = "";
          try {
            const answers = Object.fromEntries(questions.map((id) => [id, said(`previa:${id}`)]));
            const result = await post({ kind: "audio-previas", topic: "audios", note: data.note, answers });
            message.textContent = result.queued ? "En cola…" : "Respuestas enviadas al tutor.";
            await settled();
          } catch (error) {
            message.className = "error";
            message.textContent = error.message;
          } finally { send.disabled = false; }
        });
        root.append(form);
      }
    };

    const refresh = async () => {
      const before = accepted;
      try {
        const response = await fetch(data.stateUrl, { cache: "no-store" });
        if (!response.ok) return;
        const session = await response.json();
        // A read that began before the last accepted submission is older than what the page knows.
        if (before !== accepted) return;
        paint(session);
      } catch { /* an offline poll keeps the last state on screen */ }
    };
    // The state the tutor now has: this read outranks every poll still in flight.
    const settled = async () => { accepted += 1; await refresh(); };
    paint(data.session);
    setInterval(() => { if (!document.hidden) refresh(); }, 30000);
  }

  function codePage() {
    const ex = data.exercise;
    app.append(element("p", ex.ejecutable === false ? `Lenguaje: ${ex.lenguaje}` : `Lenguaje: ${ex.lenguaje} · archivo ${data.file}`, "part-kicker"), drawnText(ex.enunciado));
    if (ex.aviso) app.append(element("p", ex.aviso, "code-notice"));
    app.append(runnerStrip());
    for (const test of ex.tests.filter((t) => !t.oculto)) {
      app.append(element("h3", test.nombre), element("p", "Entrada"), element("pre", test.entrada), element("p", "Salida esperada"), element("pre", test.salida));
    }
    const hidden = ex.tests.filter((t) => t.oculto).length;
    if (hidden) app.append(element("p", `Y ${hidden} ${hidden === 1 ? "prueba oculta" : "pruebas ocultas"} que se corrigen al entregar.`, "muted"));
    const key = `learning-code:${data.topic}:${ex.id}`;
    const editor = textarea(app, "Tu código", true);
    editor.classList.add("code-editor");
    editor.spellcheck = false;
    editor.maxLength = 100000;
    // The authored rows stay the floor; the shared code field sizes the box to the preset it is filled with next,
    // then grows to its 18-row cap while the learner types. Its inline height is set when the field is enhanced.
    globalThis.lkCodeField?.grow(editor);
    let draft;
    try { draft = localStorage.getItem(key); } catch {}
    editor.value = draft ?? data.lastCode ?? ex.plantilla;
    const saveDraft = () => { try { localStorage.setItem(key, editor.value); } catch {} };
    editor.addEventListener("input", saveDraft);
    const input = textarea(app, "Mi entrada");
    const note = textarea(app, "Nota para el tutor (opcional)");
    const panel = element("section", undefined, "code-results");
    panel.setAttribute("aria-live", "polite");
    const history = element("section");
    history.append(element("h2", "Historial de entregas"));
    const when = (iso) => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("es", { dateStyle: "medium", timeStyle: "short" }); };
    const addHistory = (s) => history.append(element("p", `#${s.numero} · ${s.aviso ? "sin ejecución" : `${s.aprobados}/${s.total} pruebas`} · ${when(s.fecha)}`));
    (data.submissions || []).forEach(addHistory);
    const buttons = [];
    const states = { correcto: "✔ correcto", incorrecto: "✘ incorrecto", tiempo: "⏱ tiempo", error: "💥 error", ejecutado: "▶ ejecutado" };
    const run = async (mode) => {
      let queued = false;
      buttons.forEach((b) => b.disabled = true);
      panel.replaceChildren(element("p", "Ejecutando…"));
      const payload = { topic: data.topic, exercise: ex.id, code: editor.value };
      if (mode === "submit") { payload.kind = "code"; payload.note = note.value; }
      if (mode === "free") payload.input = input.value;
      try {
        const response = await fetch(mode === "submit" ? data.submitUrl : data.runUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (response.status === 202 || result.queued) {
          queued = true;
          panel.replaceChildren(element("p", "En cola…"));
          return;
        }
        // An answer that could not run gets an honest notice, never a score for tests that never ran (#344).
        panel.replaceChildren(result.aviso
          ? element("h2", "No se puede ejecutar aquí")
          : element("h2", mode === "free" ? "Ejecución con tu entrada" : `Resultado: ${result.aprobados}/${result.total} pruebas`));
        if (result.aviso) panel.append(element("p", result.aviso, "code-notice"));
        else {
          if (!result.compilacion.ok) panel.append(element("h3", "Error de compilación", "error"));
          if (result.compilacion.salida) panel.append(element("pre", result.compilacion.salida));
          for (const r of result.resultados) {
            panel.append(element("h3", `${r.nombre}${r.oculto ? " (oculto)" : ""} · ${states[r.estado]}`, r.estado === "correcto" ? "correct" : r.estado === "ejecutado" ? "" : "error"));
            if (!r.oculto) for (const [key, label] of [["entrada", "Entrada"], ["esperado", "Esperado"], ["obtenido", "Obtenido"], ["errores", "Errores"]]) {
              if (r[key] !== undefined && (key !== "errores" || r[key].trim())) panel.append(element("p", label), element("pre", r[key]));
            }
          }
        }
        if (mode === "submit") {
          panel.append(element("p", "Entrega guardada y enviada al tutor."));
          addHistory({ numero: Number(result.saved.split("/").pop().split(".")[0]), aprobados: result.aprobados, total: result.total, ...(result.aviso ? { aviso: result.aviso } : {}), fecha: new Date().toISOString() });
        }
      } catch (error) { panel.replaceChildren(element("p", `No se pudo ejecutar: ${error.message}`, "error")); }
      finally { buttons.forEach((b) => { b.disabled = queued && b.dataset.mode === "submit"; }); }
    };
    const actions = element("div", undefined, "code-actions");
    for (const [text, mode] of [["Probar con las pruebas visibles", "visible"], ["Probar con mi entrada", "free"], ["Entregar al tutor", "submit"]]) {
      const button = element("button", text);
      button.dataset.mode = mode;
      button.onclick = () => run(mode);
      buttons.push(button);
      actions.append(button);
    }
    const restore = element("button", "Restaurar plantilla", "secondary");
    restore.onclick = () => { if (confirm("¿Restaurar la plantilla? Se perderá el borrador actual.")) { editor.value = ex.plantilla; saveDraft(); } };
    actions.append(restore);
    app.append(actions, panel, history);
    editor.addEventListener("keydown", (event) => {
      if (event.key === "Tab") {
        event.preventDefault();
        editor.setRangeText("    ", editor.selectionStart, editor.selectionEnd, "end");
        saveDraft();
      }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); if (!buttons[0].disabled) run("visible"); }
    });
  }

  // Inside the studio the studio itself navigates; the view's own back link would move the frame.
  const embedded = window.self !== window.top;
  if (!embedded && data.topicBase) app.append(link(`← ${data.topicTitle || data.title}`, data.topicBase));
  else if (!embedded && data.kind !== "index") app.append(link("← Temas", data.home));
  // A part note and the diagnostic carry their own headings.
  if (data.kind === "diagnosis") document.body.classList.add("diagnosis-page");
  if (data.kind !== "part" && data.kind !== "diagnosis") app.append(element("h1", data.title || "Learnings"));
  if (data.kind === "audio") { audioPage(); return; }
  if (data.kind === "code") { codePage(); return; }
  if (data.kind === "index" || data.kind === "topic") {
    const list = element("ul", undefined, "navigation");
    for (const item of data.topics || data.parts || []) {
      const row = element("li");
      if (data.kind === "index") row.append(link(item.title, data.home + encodeURIComponent(item.id) + "/"));
      else if (item.written) row.append(link(item.title || item.id, data.topicBase + encodeURIComponent(item.id)));
      else row.append(element("span", `${item.title || item.id} — pendiente`, "muted"));
      list.append(row);
    }
    // An empty catalogue says so: a title over an empty list reads as a page that failed.
    if (!list.children.length) {
      list.append(element("li", data.kind === "index"
        ? "Todavía no hay temas: escribe el primero en el estudio."
        : "Este tema todavía no tiene partes escritas.", "muted"));
    }
    app.append(list);
    if (data.hasDiagnosis) app.append(link("Diagnóstico", data.topicBase + "quiz"));
    exerciseLinks();
    app.append(runnerStrip());
    return;
  }
  if (data.kind === "part") {
    const article = markdown(data.markdown);
    article.className = "prose";
    const title = article.querySelector("h1");
    if (title) {
      const match = /^Parte\s+(\d+)\s*[—–-]\s*(.+)$/i.exec(title.textContent.trim());
      const number = match?.[1] || String(data.part || "").replace(/^p/i, "");
      const subject = match?.[2] || data.title || "";
      const shortSubject = /\(([^)]+)\)\s*$/.exec(subject)?.[1] || subject;
      title.before(element("p", `Parte ${number} · ${shortSubject}`, "part-kicker"));
    }
    let mediaAnchor = null;
    if (data.video) {
      const section = element("section", undefined, "video-block");
      section.append(element("h2", "Video de la parte"));
      const src = data.topicBase + "file/" + data.video.src.split("/").map(encodeURIComponent).join("/");
      if (data.video.exists) {
        const player = element("video");
        player.controls = true;
        player.preload = "metadata";
        player.src = src;
        section.append(player);
      } else {
        const request = element("button", "🎬 Generar video");
        request.type = "button";
        const line = status();
        const note = element("p", "Todavía no hay video de esta parte: se genera con la voz y el estilo del vault.", "muted");
        let done = false;
        const showPlayer = () => {
          if (done) return;
          done = true;
          const player = element("video");
          player.controls = true;
          player.preload = "metadata";
          player.src = src;
          request.replaceWith(player);
          line.remove();
          note.remove();
        };
        const check = async () => {
          try {
            const response = await fetch(src, { method: "HEAD", cache: "no-store" });
            if (!response.ok) return false;
            showPlayer();
            return true;
          } catch {
            return false;
          }
        };
        const poll = () => {
          // One check now (the tutor may finish before the request returns) and
          // then every 5 s while the page is open; each check is a local HEAD.
          const timer = setInterval(async () => {
            if (await check()) clearInterval(timer);
          }, 5000);
          void check().then((ready) => {
            if (ready) clearInterval(timer);
          });
        };
        request.addEventListener("click", async () => {
          request.disabled = true;
          line.textContent = "Pidiendo el video al tutor…";
          try {
            await post({ kind: "video", topic: data.topic, part: data.part });
            line.textContent = "Pedido enviado. El tutor lo produce en el chat; esta página se actualiza cuando el archivo exista.";
            poll();
          } catch (error) {
            request.disabled = false;
            line.textContent = error.message;
          }
        });
        section.append(request, line, note);
      }
      if (title) title.after(section);
      else article.prepend(section);
      mediaAnchor = section;
    }
    // The same part, spoken: one row per style, the player and the download when
    // the file exists, the request when it does not.
    if (data.audio?.styles?.length) {
      const labels = { debate: "Debate", entrevista: "Entrevista", charla: "Charla", formal: "Explicación" };
      const section = element("section", undefined, "audio-block");
      section.append(element("h2", "Audio de la parte"));
      const media = (name) => data.topicBase + (data.audio.base + name).split("/").map(encodeURIComponent).join("/");
      const src = (entry) => media(entry.name);
      for (const entry of data.audio.styles) {
        const label = labels[entry.style] || entry.style;
        const row = element("div", undefined, "audio-row");
        const head = element("span", label, "audio-style");
        const srtSrc = (entry) => media(entry.srt);
        const showPlayer = () => {
          const player = element("audio");
          player.controls = true;
          player.preload = "metadata";
          player.src = src(entry);
          const download = element("a", "Descargar", "audio-download");
          download.href = src(entry);
          download.download = entry.name;
          row.replaceChildren(head, player, download);
          if (!entry.srt) return;
          if (entry.srtExists) {
            const transcript = element("a", "Transcripción", "audio-srt");
            transcript.href = srtSrc(entry);
            transcript.download = entry.srt;
            row.append(transcript);
            return;
          }
          void (async () => {
            try {
              const response = await fetch(srtSrc(entry), { method: "HEAD", cache: "no-store" });
              if (!response.ok || row.querySelector("a.audio-srt")) return;
              const transcript = element("a", "Transcripción", "audio-srt");
              transcript.href = srtSrc(entry);
              transcript.download = entry.srt;
              row.append(transcript);
            } catch { /* A delivery without a transcript is still listenable. */ }
          })();
        };
        if (entry.exists) showPlayer();
        else {
          const request = element("button", `🎧 Generar ${label.toLowerCase()}`);
          request.type = "button";
          const line = status();
          const poll = () => {
            const timer = setInterval(async () => {
              try {
                const response = await fetch(src(entry), { method: "HEAD", cache: "no-store" });
                if (!response.ok) return;
                clearInterval(timer);
                showPlayer();
              } catch { /* A missing file leaves the request available. */ }
            }, 5000);
          };
          request.addEventListener("click", async () => {
            request.disabled = true;
            line.textContent = "Pidiendo el audio al tutor…";
            try {
              await post({ kind: "audio", topic: data.topic, part: data.part, style: entry.style });
              line.textContent = "Pedido enviado. El tutor lo produce en el chat; esta página se actualiza cuando el archivo exista.";
              poll();
            } catch (error) {
              request.disabled = false;
              line.textContent = error.message;
            }
          });
          row.append(head, request, line);
        }
        section.append(row);
      }
      if (mediaAnchor) mediaAnchor.after(section);
      else if (title) title.after(section);
      else article.prepend(section);
    }
    app.append(article);
    decorate(article);
  }
  exerciseLinks();
  const frames = [];
  // A demo's frame is as tall as the demo's content, between a readable minimum and the cap; above the cap the demo scrolls.
  const DEMO_MIN = 320;
  const DEMO_MAX = 900;
  const sizeFrame = (frame, height) => {
    const style = getComputedStyle(frame);
    const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    frame.style.height = `${Math.min(DEMO_MAX, Math.max(DEMO_MIN, Math.ceil(height))) + border}px`;
  };
  if (data.demos?.length) {
    const section = element("section");
    section.append(element("h2", "Demos interactivas"));
    data.demos.forEach((path, index) => {
      // A saved part carries each demo as its own bytes, with the name it had.
      const saved = path.startsWith("data:");
      const name = saved ? data.demoNames?.[index] ?? `Demo ${index + 1}` : path.split("/").pop();
      const frame = element("iframe");
      frame.src = saved ? path : path.split("/").map(encodeURIComponent).join("/");
      frame.setAttribute("sandbox", "allow-scripts");
      // Fullscreen must be allowed explicitly, or the demo's own
      // "Pantalla completa" button is denied and looks dead.
      frame.setAttribute("allow", "fullscreen");
      frame.setAttribute("allowfullscreen", "");
      frame.title = name;
      section.append(element("h3", name), frame);
      // The demo reports its height on load; the reader asks again once the frame has loaded, to be sure of it.
      frame.addEventListener("load", () => frame.contentWindow?.postMessage({ type: "learning-demo-measure" }, "*"));
      frames.push({ frame, name });
    });
    app.append(section);
    // A narrower or wider screen rewraps a demo's text, so every demo measures again when the section changes width.
    let width = -1;
    if (window.ResizeObserver) {
      new ResizeObserver(([entry]) => {
        if (entry.contentRect.width === width) return;
        width = entry.contentRect.width;
        for (const { frame } of frames) frame.contentWindow?.postMessage({ type: "learning-demo-measure" }, "*");
      }).observe(section);
    }
  }
  app.append(runnerStrip());
  quiz();
  const questionForm = element("form", undefined, "tutor");
  questionForm.append(element("h2", "Pregunta al tutor"));
  const questionText = textarea(questionForm, "Tu pregunta u observación");
  const send = element("button", "Enviar pregunta");
  send.type = "submit";
  const questionStatus = status();
  questionForm.append(send, questionStatus);
  away(send, questionStatus);
  app.append(questionForm);
  let demo;
  window.addEventListener("message", (event) => {
    const source = frames.find((entry) => entry.frame.contentWindow === event.source);
    if (!source || !event.data) return;
    if (event.data.type === "learning-demo-height") {
      if (Number.isFinite(event.data.height)) sizeFrame(source.frame, event.data.height);
      return;
    }
    if (event.data.type !== "learning-demo" || typeof event.data.observation !== "string") return;
    const observation = `[demo ${source.name}] ${event.data.observation}`.slice(0, 2000);
    questionText.value = `${questionText.value}${questionText.value ? "\n" : ""}${observation}`;
    demo = source.name;
  });
  questionForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!questionText.value.trim()) {
      questionStatus.className = "error";
      questionStatus.textContent = "Escribe una pregunta antes de enviar.";
      questionText.focus();
      return;
    }
    send.disabled = true;
    const payload = { kind: "question", topic: data.topic, text: questionText.value.trim() };
    if (data.part) payload.part = data.part;
    if (demo) payload.demo = demo;
    try {
      const response = await post(payload);
      questionText.value = "";
      demo = undefined;
      questionStatus.className = response.queued ? "" : "correct";
      questionStatus.textContent = response.queued ? "En cola…" : "Enviada al chat";
    } catch (error) {
      questionStatus.className = "error";
      questionStatus.textContent = error.message;
    } finally {
      send.disabled = false;
    }
  });
})();
