BOOTH.scene({
  id: 'smoothing', part: '스무딩', duration: 16500,
  mount(root) {
    const B = BOOTH;
    B.caption(root, {
      title: '점수를 부드럽게 하면 <em>판정이 덜 흔들립니다</em>',
      sub: '짧은 점수 튐은 누르고, 이어지는 변화는 따라갑니다',
    });

    const cutoff = .7;
    const tau = .3;
    const sampleStep = .025;
    const sampleDuration = 12;
    const alpha = -Math.expm1(-sampleStep / tau);
    const smooth = (t, start, end) => {
      const k = B.prog(t, start, end);
      return k * k * (3 - 2 * k);
    };
    const pulses = [.83, 2.38, 8.49, 10.1];
    const samples = [];
    // Synthetic scores only. EMA uses the current sample and its causal history.
    for (let i = 0; i <= sampleDuration / sampleStep; i++) {
      const t = i * sampleStep;
      const sustained = smooth(t, 4.55, 5.2) - smooth(t, 7.4, 8.05);
      const brief = pulses.reduce((sum, start) => sum +
        smooth(t, start, start + .32) - smooth(t, start + .8, start + 1.02), 0);
      const base = .62 + .2 * sustained + .087 * brief;
      // Taper noise near the cutoff to keep the example's state changes spaced apart.
      const raw = base + .038 * B.noise(t * 11, 13) * B.clamp(Math.abs(base - cutoff) / .045);
      const previous = samples.at(-1)?.ema ?? raw;
      samples.push({raw, ema: previous + alpha * (raw - previous)});
    }

    const appear = (element, opacity) => {
      element.style.opacity = opacity;
      element.style.transform = `translateY(${(1 - opacity) * 12}px)`;
    };
    const card = B.el('div', {class: 'smoothing-chart'}, [
      B.el('div', {class: 'smoothing-chart-head'}, [
        B.el('span', {class: 'smoothing-chart-title', text: '예시 점수'}),
        B.el('div', {class: 'smoothing-legend'}, [
          B.el('span', {class: 'smoothing-legend-raw', text: 'RF 원래 점수'}),
          B.el('span', {class: 'smoothing-legend-ema', text: 'EMA 점수'}),
        ]),
      ]),
    ]);
    const svg = B.svg('svg', {
      width: 1184, height: 500, viewBox: '0 0 1184 500',
      role: 'img', 'aria-label': '같은 예시를 비교하면 EMA 점수가 0.7선을 넘나드는 횟수가 더 적습니다.',
    });
    card.append(svg);

    const plot = {left: 152, right: 972, top: 25, bottom: 287};
    const x = index => B.lerp(plot.left, plot.right, index / (samples.length - 1));
    const y = score => B.lerp(plot.bottom - 6, plot.top + 6, (score - .56) / .33);
    const label = (text, x, y, options = {}) => B.svg('text', {x, y, text, ...options});
    const line = (x1, y1, x2, y2, options = {}) => B.svg('line', {x1, y1, x2, y2, ...options});
    const thresholdY = y(cutoff);
    const reveal = B.svg('rect', {x: 0, y: 0, height: 500});
    const active = B.svg('g', {'clip-path': 'url(#smoothing-reveal)'});
    const guides = B.svg('g', {class: 'smoothing-grid'});
    for (let i = 0; i <= 6; i++) {
      const tickX = B.lerp(plot.left, plot.right, i / 6);
      guides.append(line(tickX, plot.top, tickX, 417));
    }
    guides.append(line(plot.left, plot.top, plot.right, plot.top),
      line(plot.left, plot.bottom, plot.right, plot.bottom));
    svg.append(
      B.svg('defs', {}, [B.svg('clipPath', {id: 'smoothing-reveal'}, [reveal])]),
      guides,
      line(plot.left, thresholdY, plot.right, thresholdY, {class: 'smoothing-cutoff-line'}),
      label('0.7', 32, thresholdY - 7, {class: 'smoothing-cutoff smoothing-mono'}),
      label('기준선', 32, thresholdY + 30, {class: 'smoothing-muted'}),
      label('시간 →', plot.right, 467, {class: 'smoothing-muted', 'text-anchor': 'end'}),
    );

    const series = [
      {key: 'raw', label: 'RF', color: 'var(--cool)', row: 342, radius: 10},
      {key: 'ema', label: 'RF+EMA', color: 'var(--brand)', row: 405, radius: 7},
    ];
    const traces = B.svg('g', {opacity: .54});
    const markers = B.svg('g');
    const statusColor = over => over ? 'var(--bad)' : 'var(--brand)';

    function statusStrip({key, row}) {
      const strip = B.svg('g');
      let start = 0;
      let over = samples[0][key] >= cutoff;
      function segment(end) {
        strip.append(B.svg('rect', {
          x: x(start), y: row - 5, width: x(end) - x(start), height: 10, fill: statusColor(over),
        }));
        start = end;
      }
      for (let i = 1; i < samples.length; i++) {
        const now = samples[i][key];
        if ((now >= cutoff) === over) continue;
        const previous = samples[i - 1][key];
        segment(i - 1 + (cutoff - previous) / (now - previous));
        over = !over;
      }
      segment(samples.length - 1);
      return strip;
    }

    series.forEach(seriesItem => {
      const {key, row, color, radius} = seriesItem;
      const points = samples.map((sample, i) => `${x(i).toFixed(2)},${y(sample[key]).toFixed(2)}`).join(' ');
      const trace = B.svg('polyline', {
        points, fill: 'none', stroke: color, 'stroke-width': key === 'raw' ? 4 : 6,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      });
      const strip = statusStrip(seriesItem);
      traces.append(trace.cloneNode(), strip.cloneNode(true));
      active.append(trace, strip);
      svg.append(label(seriesItem.label, 32, row + 9, {class: 'smoothing-row-label', fill: color}));

      const marker = B.svg('circle', {r: radius, fill: 'var(--bg2)', stroke: color, 'stroke-width': 4});
      const stripMarker = B.svg('circle', {class: 'smoothing-strip-marker', cy: row, r: 7});
      const badge = B.svg('g', {class: 'smoothing-state'});
      const signal = B.svg('circle', {cx: 1024, cy: row, r: 7, fill: 'currentColor'});
      const state = label('', 1041, row + 9, {fill: 'currentColor'});
      badge.append(B.svg('rect', {x: 1003, y: row - 23, width: 145, height: 46, rx: 12}), signal, state);
      svg.append(badge);
      markers.append(marker, stripMarker);
      Object.assign(seriesItem, {marker, stripMarker, badge, state});
    });
    const cursor = line(0, plot.top, 0, 427, {class: 'smoothing-cursor'});
    svg.append(traces, active, cursor, markers);

    function comparison(label, before, after, unit, className) {
      return B.el('div', {class: `smoothing-metric ${className}`}, [
        B.el('div', {class: 'smoothing-metric-heading'}, [
          B.el('span', {text: label}), B.el('span', {class: 'smoothing-unit', text: unit}),
        ]),
        B.el('div', {class: 'smoothing-metric-values'}, [
          B.el('div', {}, [B.el('strong', {class: 'b-num', text: before}), B.el('span', {text: 'RF'})]),
          B.el('span', {class: 'smoothing-metric-arrow', 'aria-hidden': 'true', text: '→'}),
          B.el('div', {}, [B.el('strong', {class: 'b-num', text: after}), B.el('span', {text: 'RF+EMA'})]),
        ]),
      ]);
    }

    const results = B.el('aside', {class: 'smoothing-results', 'aria-label': '교차검증 결과'}, [
      B.el('div', {class: 'smoothing-results-label', html: '기존 RF · <b>τ 0.3초</b> 재생 평가'}),
      comparison('깜빡임', '6.9', '3.0', '회/분', 'smoothing-flicker'),
      comparison('확정 지연', '3.00', '3.10', '초', 'smoothing-delay'),
    ]);
    const formula = B.el('div', {class: 'smoothing-formula'}, [
      B.el('span', {text: '새 점수 = 이전 점수 + α·(지금 − 이전)'}),
      B.el('span', {class: 'smoothing-tau', text: 'τ = 0.3초'}),
    ]);
    const serviceTau = B.el('span', {class: 'smoothing-service', text: '서비스 현재값 τ 0.5초 (임시 · 평가 후 확정)'});
    formula.append(serviceTau);
    root.append(B.el('div', {class: 'smoothing-layout'}, [card, results, formula]));

    return {
      update(t) {
        appear(card, B.tween(t, 0, 650, 0, 1, 'out'));
        appear(results, B.tween(t, 350, 1000, 0, 1, 'out'));
        appear(formula, B.tween(t, 800, 1450, 0, 1, 'out'));
        const travel = B.prog(t, 1250, 14500);
        const index = travel * (samples.length - 1);
        const left = Math.floor(index);
        const right = Math.min(left + 1, samples.length - 1);
        const cursorX = x(index);
        B.attr(cursor, {x1: cursorX, x2: cursorX});
        B.attr(reveal, {width: cursorX});

        series.forEach(({key, marker, stripMarker, badge, state}) => {
          const value = B.lerp(samples[left][key], samples[right][key], index - left);
          const over = value >= cutoff;
          B.attr(marker, {cx: cursorX, cy: y(value)});
          B.attr(stripMarker, {cx: cursorX, fill: statusColor(over)});
          badge.style.color = statusColor(over);
          const status = over ? '이탈 의심' : '기준 미만';
          if (state.textContent !== status) state.textContent = status;
        });
        const cursorOpacity = B.tween(t, 14300, 15000, 1, 0);
        markers.setAttribute('opacity', cursorOpacity);
        cursor.setAttribute('opacity', .7 * cursorOpacity);
        results.style.setProperty('--smoothing-emphasis', B.tween(t, 14300, 15000, 0, 1));
        appear(serviceTau, B.tween(t, 2400, 3000, 0, 1, 'out'));
      },
    };
  },
});
