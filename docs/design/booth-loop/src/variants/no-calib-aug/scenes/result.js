BOOTH.scene({
  id: 'result', part: '결과', duration: 16000,
  mount(root) {
    const B = BOOTH;
    const el = (tag, name, kids = [], attrs = {}) => B.el(tag, {class: `result-${name}`, ...attrs}, kids);

    B.caption(root, {
      title: '판정은 덜 깜빡이고, <em>이탈은 더 자주 잡았습니다</em>',
      sub: '기존 RF · 사람 6명 단위 교차검증 · EMA τ 0.3초 재생 평가',
    });

    const metrics = [
      {label: '깜빡임', context: '회/분', before: 25.5, after: 3.0, decimals: 1},
      {label: '3초 확정률', before: 53.4, after: 79.8, decimals: 1, suffix: '%'},
      {label: '균형 정확도', context: '같은 프레임', before: 0.781, after: 0.882, decimals: 3, method: 'RF'},
      {label: '오확정', context: '늘지 않음', before: 10, after: 10, decimals: 0, suffix: '건'},
    ];
    const cards = metrics.map(metric => {
      const {label, context, suffix, method = 'RF+EMA'} = metric;
      const before = el('span', 'number b-num');
      const after = el('span', 'number b-num');
      const column = (name, label, number) => el('div', name, [
        el('div', 'method', [label]),
        el('div', 'reading', [number, suffix ? el('span', 'unit', [suffix]) : null]),
      ]);
      const values = el('div', 'comparison', [
        column('rule', '규칙', before),
        el('span', 'arrow', ['→'], {'aria-hidden': 'true'}),
        column(metric.before === metric.after ? 'same' : 'rf', method, after),
      ]);
      const card = el('section', 'card', [
        el('div', 'card-header', [el('h2', 'metric', [label]), context ? el('span', 'context', [context]) : null]),
        values,
      ]);
      return {card, values, before, after, metric};
    });

    const variants = [
      {label: '규칙', rate: 25.5, style: 'rule'},
      {label: '규칙+EMA', rate: 10.8, style: 'rule'},
      {label: 'RF', rate: 6.9, style: 'rf'},
      {label: 'RF+EMA', rate: 3.0, style: 'rf'},
    ];
    const bars = variants.map(({label, rate, style}) => {
      const fill = el('div', `chart-fill result-${style}-fill`);
      const value = el('span', `chart-value result-${style} b-num`, [B.fmt(rate)]);
      const row = el('li', 'chart-row', [
        el('div', 'chart-label', [label, value]),
        el('div', 'chart-track', [fill]),
      ]);
      return {row, fill, value, rate};
    });
    const chart = el('section', 'card result-chart', [
      el('h2', 'metric', ['단계별 깜빡임']),
      el('p', 'chart-caption', ['회/분 · 낮을수록 안정적']),
      el('ul', 'chart-list', bars.map(bar => bar.row)),
    ]);
    const limitation = el('p', 'limitation', ['사람 6명·촬영 안내 라벨 기준. 실사용 측정은 진행 중.']);
    root.append(el('div', 'layout', [el('div', 'metrics', cards.map(card => card.card)), chart]), limitation);

    return {
      update(t) {
        cards.forEach(({values, before, after, metric}, index) => {
          const start = 450 + index * 2100;
          const progress = B.tween(t, start, start + 1700, 0, 1, 'out');
          values.style.opacity = B.tween(t, start, start + 550, 0, 1);
          before.textContent = B.fmt(metric.before * progress, metric.decimals);
          after.textContent = B.fmt(metric.after * progress, metric.decimals);
        });
        chart.style.opacity = B.tween(t, 850, 1500, 0, 1);
        bars.forEach(({fill, value, rate}, index) => {
          const start = 1950 + index * 2300;
          const progress = B.tween(t, start, start + 1650, 0, 1, 'out');
          fill.style.width = `${rate / variants[0].rate * progress * 100}%`;
          value.style.opacity = B.tween(t, start + 100, start + 700, 0, 1);
        });
        const ending = B.tween(t, 11000, 11650, 0, 1, 'out');
        bars[bars.length - 1].row.style.setProperty('--result-best', B.tween(t, 12300, 13000, 0, 1));
        limitation.style.opacity = ending;
        limitation.style.transform = `translateY(${(1 - ending) * 14}px)`;
      },
    };
  },
});
