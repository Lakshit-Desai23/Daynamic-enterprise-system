/**
 * The workflow map: states as boxes, allowed moves as arrows, time limits as clock badges.
 * States can be dragged into place, and dragging from a state's + handle onto another state
 * adds a move between them.
 */
const NODE_W = 158,
  NODE_H = 50,
  COL = 236,
  ROW = 104,
  PAD = 40;
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const short = (text, n) => (text.length > n ? text.slice(0, n - 1) + '…' : text);

/** Columns by steps from the first state; states it cannot reach go in a last column. */
export function autoLayout(states, initial, transitions) {
  const depth = new Map([[initial, 0]]),
    queue = [initial];
  while (queue.length) {
    const s = queue.shift();
    for (const t of transitions)
      if (t.from === s && !depth.has(t.to)) {
        depth.set(t.to, depth.get(s) + 1);
        queue.push(t.to);
      }
  }
  const last = Math.max(0, ...depth.values()) + 1,
    columns = new Map();
  for (const s of states) {
    const c = depth.has(s) ? depth.get(s) : last;
    if (!columns.has(c)) columns.set(c, []);
    columns.get(c).push(s);
  }
  const tallest = Math.max(...[...columns.values()].map((c) => c.length)),
    layout = {};
  for (const [c, list] of columns)
    list.forEach((s, i) => {
      // Each column is centred against the tallest one.
      layout[s] = { x: PAD + c * COL, y: PAD + ((tallest - list.length) * ROW) / 2 + i * ROW };
    });
  return layout;
}

const hours = (minutes) =>
  minutes % 1440 === 0
    ? `${minutes / 1440} day${minutes === 1440 ? '' : 's'}`
    : minutes % 60 === 0
      ? `${minutes / 60} h`
      : `${minutes} min`;

export function workflowGraph(root, options) {
  const { states, initial, transitions, timers = [] } = options;
  let layout = { ...autoLayout(states, initial, transitions), ...(options.layout || {}) };
  for (const s of Object.keys(layout)) if (!states.includes(s)) delete layout[s];
  let drag = null,
    link = null;

  function edgePath(t, index, siblings) {
    const a = layout[t.from],
      b = layout[t.to],
      spread = (index - (siblings - 1) / 2) * 16;
    if (b.x > a.x + NODE_W / 2) {
      // Forward: right side to left side.
      const x1 = a.x + NODE_W,
        y1 = a.y + NODE_H / 2 + spread,
        x2 = b.x,
        y2 = b.y + NODE_H / 2 + spread,
        dx = Math.max(40, (x2 - x1) / 2);
      return {
        d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`,
        mid: [(x1 + x2) / 2, (y1 + y2) / 2],
      };
    }
    if (Math.abs(a.x - b.x) <= NODE_W / 2) {
      // Same column: around the right side.
      const down = b.y > a.y,
        x1 = a.x + NODE_W,
        y1 = a.y + NODE_H / 2 + (down ? 8 : -8),
        x2 = b.x + NODE_W,
        y2 = b.y + NODE_H / 2 + (down ? -8 : 8),
        bulge = 60 + Math.abs(spread) * 2;
      return {
        d: `M${x1},${y1} C${x1 + bulge},${y1} ${x2 + bulge},${y2} ${x2},${y2}`,
        mid: [x1 + bulge * 0.75, (y1 + y2) / 2],
      };
    }
    // Backward (a loop back to an earlier step): below both boxes.
    const x1 = a.x + NODE_W / 2 + spread,
      y1 = a.y + NODE_H,
      x2 = b.x + NODE_W / 2 + spread,
      y2 = b.y + NODE_H,
      drop = Math.max(y1, y2) + 46 + Math.abs(spread);
    return {
      d: `M${x1},${y1} C${x1},${drop} ${x2},${drop} ${x2},${y2}`,
      mid: [(x1 + x2) / 2, drop - 12],
    };
  }

  function edgesHtml() {
    const pairs = new Map();
    for (const t of transitions) {
      const key = [t.from, t.to].sort().join('\u0000');
      if (!pairs.has(key)) pairs.set(key, []);
      pairs.get(key).push(t);
    }
    const edges = transitions
      .filter((t) => layout[t.from] && layout[t.to])
      .map((t) => {
        const group = pairs.get([t.from, t.to].sort().join('\u0000')),
          { d, mid } = edgePath(t, group.indexOf(t), group.length),
          label = short(t.name, 22),
          w = label.length * 6.4 + 16;
        return `<g class="wg-edge" data-edge="${esc(t.id)}" tabindex="0" role="button" aria-label="Move ${esc(t.name)}: ${esc(t.from)} to ${esc(t.to)}. Open to edit."><path d="${d}" class="wg-hit"/><path d="${d}" class="wg-line" marker-end="url(#wg-arrow)"/><rect x="${mid[0] - w / 2}" y="${mid[1] - 11}" width="${w}" height="22" rx="11" class="wg-label-bg"/><text x="${mid[0]}" y="${mid[1] + 4}" text-anchor="middle" class="wg-label">${esc(label)}</text><title>${esc(t.name)} · ${esc(t.from)} → ${esc(t.to)} · ${t.roles.length} role${t.roles.length === 1 ? '' : 's'}${t.approvals > 1 ? ` · ${t.approvals} approvals` : ''}</title></g>`;
      })
      .join('');
    return edges;
  }
  function draw() {
    const width = Math.max(...states.map((s) => layout[s].x)) + NODE_W + PAD + 80,
      height = Math.max(...states.map((s) => layout[s].y)) + NODE_H + PAD + 70,
      edges = edgesHtml();
    const nodes = states
      .map((s) => {
        const p = layout[s],
          out = transitions.filter((t) => t.from === s).length,
          clocks = timers.filter((r) => r.age.state === s),
          end = out === 0;
        return `<g class="wg-node${s === initial ? ' initial' : ''}${end ? ' end' : ''}" data-node="${esc(s)}" transform="translate(${p.x},${p.y})"><rect width="${NODE_W}" height="${NODE_H}" rx="12" class="wg-box" tabindex="0" role="button" aria-label="State ${esc(s)}${s === initial ? ', first state' : ''}${end ? ', final state' : ''}. Drag to move."/>${s === initial ? '<circle cx="16" cy="25" r="5" class="wg-start"/>' : ''}<text x="${s === initial ? 28 : 14}" y="22" class="wg-name">${esc(short(s, 18))}</text><text x="${s === initial ? 28 : 14}" y="39" class="wg-sub">${s === initial ? 'Start · ' : end ? 'Final · ' : ''}${out} move${out === 1 ? '' : 's'} out</text><g class="wg-handle" data-handle="${esc(s)}" transform="translate(${NODE_W},${NODE_H / 2})" role="button" tabindex="0" aria-label="Add a move from ${esc(s)}"><circle r="10"/><path d="M-4,0H4M0,-4V4"/><title>Drag onto another state, or click, to add a move</title></g>${clocks
          .map(
            (r, i) =>
              `<g class="wg-clock" data-timer="${esc(r.id)}" transform="translate(${8 + i * 74},${NODE_H + 6})" role="button" tabindex="0" aria-label="Time limit ${esc(r.name)}"><rect width="70" height="20" rx="10"/><text x="35" y="14" text-anchor="middle">⏱ ${esc(hours(r.age.minutes))}</text><title>${esc(r.name)}${r.enabled ? '' : ' (off)'}</title></g>`,
          )
          .join('')}</g>`;
      })
      .join('');
    root.innerHTML = `<div class="wg-toolbar"><span>Drag states to arrange them. Drag a <b>+</b> onto another state to add a move. Click an arrow to edit it.</span><button type="button" class="button small" data-tidy>Tidy up</button></div><div class="wg-scroll"><svg class="wg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="group" aria-label="Workflow map"><defs><marker id="wg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" class="wg-arrowhead"/></marker></defs><g class="wg-edges">${edges}</g>${nodes}<path class="wg-ghost" d="" hidden/></svg></div>`;
    wire();
  }

  const point = (svg, e) => {
    const r = svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  function nodeAt(x, y) {
    return states.find((s) => {
      const p = layout[s];
      return x >= p.x && x <= p.x + NODE_W && y >= p.y && y <= p.y + NODE_H;
    });
  }
  function wireEdges() {
    root.querySelectorAll('[data-edge]').forEach((g) => {
      g.onclick = () => options.onEditTransition?.(g.dataset.edge);
      g.onkeydown = (e) => e.key === 'Enter' && options.onEditTransition?.(g.dataset.edge);
    });
  }
  function wire() {
    const svg = root.querySelector('svg');
    root.querySelector('[data-tidy]').onclick = () => {
      layout = autoLayout(states, initial, transitions);
      draw();
      options.onLayout?.(null);
    };
    wireEdges();
    root.querySelectorAll('[data-timer]').forEach((g) => {
      g.onpointerdown = (e) => e.stopPropagation();
      g.onclick = (e) => {
        e.stopPropagation();
        options.onEditTimer?.(g.dataset.timer);
      };
      g.onkeydown = (e) => e.key === 'Enter' && options.onEditTimer?.(g.dataset.timer);
    });
    root.querySelectorAll('[data-handle]').forEach((h) => {
      h.onkeydown = (e) => e.key === 'Enter' && options.onAddTransition?.(h.dataset.handle, null);
      h.onpointerdown = (e) => {
        e.stopPropagation();
        e.preventDefault();
        h.setPointerCapture(e.pointerId);
        link = { from: h.dataset.handle, start: point(svg, e), moved: false };
      };
      h.onpointermove = (e) => {
        if (!link) return;
        const p = point(svg, e),
          a = layout[link.from],
          ghost = svg.querySelector('.wg-ghost');
        link.moved = link.moved || Math.hypot(p.x - link.start.x, p.y - link.start.y) > 6;
        ghost.hidden = false;
        ghost.setAttribute('d', `M${a.x + NODE_W},${a.y + NODE_H / 2} L${p.x},${p.y}`);
        svg
          .querySelectorAll('.wg-node')
          .forEach((n) =>
            n.classList.toggle(
              'target',
              n.dataset.node === nodeAt(p.x, p.y) && n.dataset.node !== link.from,
            ),
          );
      };
      h.onpointerup = (e) => {
        if (!link) return;
        const p = point(svg, e),
          target = link.moved ? nodeAt(p.x, p.y) : null,
          from = link.from;
        link = null;
        svg.querySelector('.wg-ghost').hidden = true;
        svg.querySelectorAll('.wg-node.target').forEach((n) => n.classList.remove('target'));
        if (target === from) return;
        options.onAddTransition?.(from, target || null);
      };
    });
    root.querySelectorAll('[data-node]').forEach((g) => {
      const box = g.querySelector('.wg-box');
      box.onpointerdown = (e) => {
        e.preventDefault();
        box.setPointerCapture(e.pointerId);
        const p = point(svg, e),
          s = g.dataset.node;
        drag = { s, dx: p.x - layout[s].x, dy: p.y - layout[s].y, moved: false, start: p };
      };
      box.onpointermove = (e) => {
        if (!drag) return;
        const p = point(svg, e);
        drag.moved = drag.moved || Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > 4;
        if (!drag.moved) return;
        layout[drag.s] = {
          x: Math.max(0, Math.round((p.x - drag.dx) / 8) * 8),
          y: Math.max(0, Math.round((p.y - drag.dy) / 8) * 8),
        };
        g.setAttribute('transform', `translate(${layout[drag.s].x},${layout[drag.s].y})`);
        svg.querySelector('.wg-edges').innerHTML = edgesHtml();
        wireEdges();
      };
      box.onpointerup = () => {
        if (!drag) return;
        const moved = drag.moved;
        drag = null;
        if (moved) {
          draw();
          options.onLayout?.({ ...layout });
        } else options.onSelectState?.(g.dataset.node);
      };
      box.onkeydown = (e) => e.key === 'Enter' && options.onSelectState?.(g.dataset.node);
    });
  }
  draw();
}
