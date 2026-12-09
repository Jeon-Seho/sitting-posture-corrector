BOOTH.scene({
  id: 'threshold', part: '임계값', duration: 13500,
  mount(root) {
    const B = BOOTH;
    B.caption(root, {
      title: '경계는 하나, <em>눈금만 바꿉니다</em>',
      sub: 'RF 확률 0.5를 기존 판정기의 0.7 자리에 맞춰 그대로 씁니다',
    });

    const probabilityCutoff = .5;
    const scoreCutoff = .7;
    const toScore = p => p <= probabilityCutoff ? 1.4 * p : .4 + .6 * p;
    const plot = {left: 130, right: 1012, top: 108, bottom: 546};
    const x = p => B.lerp(plot.left, plot.right, p);
    const y = s => B.lerp(plot.bottom, plot.top, s);
    const bendX = x(probabilityCutoff);
    const bendY = y(scoreCutoff);
    const line = (x1, y1, x2, y2, options = {}) => B.svg('line', {x1, y1, x2, y2, ...options});
    const label = (text, x, y, options = {}) => B.svg('text', {x, y, text, ...options});

    const svg = B.svg('svg', {
      width: 1096, height: 656, viewBox: '0 0 1096 656',
      role: 'img', 'aria-label': 'RF 확률을 가로축에, 서비스 점수를 세로축에 표시한 변환 그래프. 확률 0.5에서 점수 0.7에 닿습니다.',
    });
    const chart = B.el('div', {class: 'threshold-chart'}, [svg]);
    const reveal = B.svg('rect', {x: 0, y: 0, height: 656});
    const guides = B.svg('path', {
      d: `M${plot.left},${bendY} H${bendX} V${plot.bottom}`, class: 'threshold-cutoff-guide',
    });
    const trace = B.svg('g', {class: 'threshold-trace'}, [
      line(plot.left, plot.bottom, bendX, bendY, {stroke: 'var(--brand)'}),
      line(bendX, bendY, plot.right, plot.top, {stroke: 'var(--bad)'}),
    ]);
    const faintTrace = trace.cloneNode(true);
    faintTrace.setAttribute('opacity', '.38');
    trace.setAttribute('clip-path', 'url(#threshold-reveal)');

    svg.append(
      B.svg('defs', {}, [B.svg('clipPath', {id: 'threshold-reveal'}, [reveal])]),
      B.svg('rect', {
        x: plot.left, y: plot.top, width: plot.right - plot.left, height: plot.bottom - plot.top,
        class: 'threshold-plot',
      }),
      guides,
      B.svg('path', {
        d: `M${plot.left},${plot.top} V${plot.bottom} H${plot.right}`, class: 'threshold-axes',
      }),
      faintTrace, trace,
      label('서비스 점수 s', 38, 62, {class: 'threshold-axis-title'}),
      label('RF 확률 p', plot.right, 622, {class: 'threshold-axis-title', 'text-anchor': 'end'}),
      label('0', plot.left - 24, plot.bottom + 38, {class: 'threshold-tick', 'text-anchor': 'end'}),
      label('1', plot.left - 25, plot.top + 10, {class: 'threshold-tick', 'text-anchor': 'end'}),
      label('1', plot.right, plot.bottom + 39, {class: 'threshold-tick', 'text-anchor': 'middle'}),
      label('0.7', plot.left - 25, bendY + 11, {class: 'threshold-tick threshold-cutoff', 'text-anchor': 'end'}),
      label('0.5', bendX, plot.bottom + 51, {class: 'threshold-tick threshold-cutoff', 'text-anchor': 'middle'}),
    );

    const projection = B.svg('path', {class: 'threshold-projection'});
    const pDot = B.svg('circle', {cy: plot.bottom, r: 9, class: 'threshold-axis-dot'});
    const sDot = B.svg('circle', {cx: plot.left, r: 9, class: 'threshold-axis-dot'});
    const anchor = B.svg('circle', {cx: bendX, cy: bendY, r: 12, class: 'threshold-anchor'});
    const point = B.svg('circle', {r: 8, class: 'threshold-point'});
    svg.append(projection, pDot, sDot, anchor, point);

    const card = B.el('div', {class: 'threshold-mapping'}, [
      B.el('div', {class: 'threshold-mapping-step'}, [
        B.el('span', {text: 'RF 확률 눈금'}),
        B.el('strong', {class: 'b-num', text: '0.5'}),
      ]),
      B.el('span', {class: 'threshold-mapping-arrow', 'aria-hidden': 'true', text: '↓'}),
      B.el('div', {class: 'threshold-mapping-step'}, [
        B.el('span', {text: '판정기 점수 눈금'}),
        B.el('strong', {class: 'b-num', text: '0.7'}),
      ]),
      B.el('div', {class: 'threshold-conclusion', text: '같은 경계 · 판정기는 그대로'}),
    ]);
    const conclusion = card.querySelector('.threshold-conclusion');
    root.append(B.el('div', {class: 'threshold-layout'}, [chart, card]));

    return {
      update(t) {
        const opening = B.tween(t, 0, 650, 0, 1, 'out');
        const sideOpening = B.tween(t, 250, 900, 0, 1, 'out');
        chart.style.opacity = opening;
        chart.style.transform = `translateY(${(1 - opening) * 12}px)`;
        card.style.opacity = sideOpening;
        card.style.transform = `translateY(${(1 - sideOpening) * 12}px)`;

        const p = B.tween(t, 1100, 3700, .16, probabilityCutoff)
          + B.tween(t, 5400, 8000, 0, .38)
          - B.tween(t, 9200, 11900, 0, .38);
        const atCutoff = 1 - B.clamp(Math.abs(p - probabilityCutoff) / .05);
        const cursorX = x(p);
        const cursorY = y(toScore(p));

        B.attr(reveal, {width: x(B.tween(t, 550, 3350, 0, 1)) + 8});
        B.attr(guides, {opacity: B.lerp(.42, 1, atCutoff)});
        B.attr(projection, {
          d: `M${plot.left},${cursorY} H${cursorX} V${plot.bottom}`,
          opacity: B.lerp(.8, 0, atCutoff),
        });
        B.attr(pDot, {cx: cursorX});
        B.attr(sDot, {cy: cursorY});
        B.attr(point, {cx: cursorX, cy: cursorY});
        B.attr(anchor, {opacity: B.lerp(.5, 1, atCutoff)});
        card.style.setProperty('--threshold-alignment', atCutoff);
        const told = B.tween(t, 3900, 4500, 0, 1, 'out');
        conclusion.style.opacity = told;
        conclusion.style.transform = `translateY(${(1 - told) * 12}px)`;
      },
    };
  },
});
