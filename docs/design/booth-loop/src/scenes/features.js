(() => {
  const B = BOOTH;
  const neutral = {drop: 0, lean: 0, tilt: 0, sink: 0, near: 0, raise: 0};
  // Each phase: pose blends over [start, end] (1.6 s), then holds ~2 s so the bars can be read.
  const phases = [
    {start: 0, end: 0, label: '기준 자세 등록', pose: neutral},
    {start: 2100, end: 3700, label: '고개 숙임', pose: {...neutral, drop: 1, raise: .7}},
    {start: 5700, end: 7300, label: '옆으로 기울기', pose: {...neutral, lean: 1, tilt: .9}},
    {start: 9300, end: 10900, label: '몸 내려앉음', pose: {...neutral, sink: 1}},
    {start: 12900, end: 14500, label: '카메라에서 멀어짐', pose: {...neutral, near: -1}},
    {start: 16500, end: 18000, label: '기준 자세 복귀', pose: neutral},
  ];
  // Per-feature display scale (synthetic geometry; only sign and center are labeled).
  const scales = [.27, .22, .2, .035, .4, .2];
  const features = [
    {name: '고개 높이 차', icon: 'M14 5v18m-5-18h10M5 23h18'},
    {name: '좌우 치우침', icon: 'M5 9v10m18-10v10M5 14h18m-5-5 5 5-5 5'},
    {name: '어깨 기울기', icon: 'M4 21h20M4 17l20-9m0 0v13'},
    {name: '얼굴 세로 길이 변화', icon: 'M5 7h8m-8 14h8m3-14h7m-3 0v14m-4 0h7'},
    {name: '어깨 높이 변화', icon: 'M4 7h20M4 21h20m-10-14v14m-4-4 4 4 4-4'},
    {name: '어깨폭 비 − 1', icon: 'M4 7v14m20-14v14M4 14h20m-16-4-4 4 4 4m12-8 4 4-4 4'},
  ];

  function midpoint(a, b) {
    return {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
  }

  function measure(points) {
    const [nose, eyeL, eyeR, earL, earR, lipL, lipR, left, right] = points;
    return {
      nose, left, right,
      eyes: midpoint(eyeL, eyeR),
      mouth: midpoint(lipL, lipR),
      ears: midpoint(earL, earR),
      shoulders: midpoint(left, right),
      span: Math.hypot(left.x - right.x, left.y - right.y),
    };
  }

  function deltas(now, base) {
    return [
      (now.shoulders.y - now.nose.y) / now.span - (base.shoulders.y - base.nose.y) / base.span,
      (now.ears.x - now.shoulders.x) / now.span - (base.ears.x - base.shoulders.x) / base.span,
      (now.left.y - now.right.y) / now.span - (base.left.y - base.right.y) / base.span,
      (now.mouth.y - now.eyes.y) / now.span - (base.mouth.y - base.eyes.y) / base.span,
      (now.shoulders.y - base.shoulders.y) / base.span,
      now.span / base.span - 1,
    ];
  }

  function vertical(x, top, bottom) {
    return `M${x},${top}V${bottom}m-8,0h16M${x - 8},${top}h16`;
  }

  function horizontal(y, start, end) {
    return `M${start},${y}H${end}m0,-8v16M${start},${y - 8}v16`;
  }

  function drawGuides(now, base) {
    const {nose, shoulders, ears, eyes, mouth, left, right} = now;
    const faceEdge = ears.x + 96;
    const heightEdge = base.right.x - 39;
    const widthY = shoulders.y + 38;
    const tiltLeftY = left.y + 29;
    const tiltRightY = right.y + 29;
    return [
      vertical(nose.x, nose.y, shoulders.y),
      horizontal(ears.y - 34, shoulders.x, ears.x),
      `M${right.x},${tiltRightY}L${left.x},${tiltLeftY}V${tiltRightY}H${right.x}`,
      vertical(faceEdge, eyes.y, mouth.y),
      vertical(heightEdge, base.shoulders.y, shoulders.y),
      horizontal(widthY, right.x, left.x),
    ];
  }

  B.scene({
    id: 'features', part: '입력 특징', duration: 20000,
    mount(root) {
      B.caption(root, {
        title: '자세는 <em>지금 − 기준</em>으로 읽습니다',
        sub: '어깨폭으로 크기를 맞춰 자세 변화를 비교합니다',
      });

      const action = B.el('h2', {class: 'features-action'});
      const registration = B.el('div', {class: 'features-registration'}, [
        B.el('span', {text: '3초간 바른 자세'}),
      ]);
      const progress = B.el('div', {class: 'features-progress'});
      registration.append(B.el('div', {class: 'features-progress-track'}, [progress]));
      const legend = B.el('div', {class: 'features-legend'}, [
        B.el('span', {class: 'features-legend-reference', text: '기준'}),
        B.el('span', {class: 'features-legend-current', text: '지금'}),
      ]);

      const svg = B.svg('svg', {class: 'features-camera-svg', viewBox: '0 0 680 480', 'aria-hidden': 'true'});
      svg.append(B.svg('defs', {}, [
        B.svg('pattern', {id: 'features-grid', width: 40, height: 40, patternUnits: 'userSpaceOnUse'}, [
          B.svg('path', {d: 'M40 0H0V40', class: 'features-grid-line'}),
        ]),
        B.svg('linearGradient', {id: 'features-figure-fade', x1: '0', x2: '0', y1: '0', y2: '1'}, [
          B.svg('stop', {offset: '.71', 'stop-color': 'var(--ink)'}),
          B.svg('stop', {offset: '1', 'stop-color': 'var(--ink)', 'stop-opacity': '0'}),
        ]),
        B.svg('mask', {id: 'features-figure-mask', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 680, height: 480}, [
          B.svg('rect', {width: 680, height: 480, fill: 'url(#features-figure-fade)'}),
        ]),
      ]), B.svg('rect', {x: 22, y: 10, width: 636, height: 450, rx: 14, fill: 'url(#features-grid)'}),
      B.svg('path', {d: 'M23 43V11h32m570 0h32v32M23 427v32h32m570 0h32v-32', class: 'features-grid-corners'}));

      const figures = B.svg('g', {mask: 'url(#features-figure-mask)'});
      const figureOptions = {x: 340, y: 228, size: .69};
      const current = B.figure(figures, {...figureOptions, dotColor: 'var(--ink)'});
      current.g.setAttribute('class', 'features-current');
      const reference = B.figure(figures, {...figureOptions, color: 'var(--cool)', dotColor: 'var(--cool)'});
      reference.g.setAttribute('class', 'features-reference');
      const base = measure(reference.points);
      const guides = features.map(() => B.svg('path', {class: 'features-guide'}));
      svg.append(figures, ...guides);

      const rows = features.map(({name, icon}, index) => {
        const bar = B.el('div', {class: 'features-bar'});
        const tip = B.el('div', {class: 'features-tip'});
        const plot = B.el('div', {class: 'features-plot', 'aria-hidden': 'true'}, [bar, tip]);
        const symbol = B.svg('svg', {class: 'features-icon', viewBox: '0 0 28 28', 'aria-hidden': 'true'}, [B.svg('path', {d: icon})]);
        const row = B.el('li', {class: 'features-row'}, [
          B.el('span', {class: 'features-index', text: '①②③④⑤⑥'[index]}),
          symbol, B.el('span', {class: 'features-name', text: name}), plot,
        ]);
        return {row, plot, bar, tip};
      });

      root.append(
        B.el('div', {class: 'features-layout'}, [
          B.el('section', {class: 'features-camera'}, [
            B.el('div', {class: 'features-camera-header'}, [action, registration, legend]), svg,
          ]),
          B.el('section', {class: 'features-panel'}, [
            B.el('div', {class: 'features-panel-header'}, [
              B.el('h2', {text: '기준 대비 변화'}),
              B.el('div', {class: 'features-axis b-num', 'aria-label': '음수, 기준값 0, 양수'},
                ['−', '0', '+'].map(text => B.el('span', {text}))),
            ]),
            B.el('ul', {class: 'features-rows'}, rows.map(({row}) => row)),
          ]),
        ]),
        B.el('div', {class: 'features-footer'}, [
          B.el('div', {class: 'features-rule'}, [B.el('span', {text: '서비스 규칙'}), B.el('strong', {text: '① ② ③만'})]),
          B.el('div', {class: 'features-rf'}, [B.el('span', {text: 'RF'}), B.el('strong', {text: '6개 모두'})]),
          B.el('div', {class: 'features-noz'}, [B.el('span', {text: 'z(깊이)는 안 씀 → 거리 변화는'}), B.el('strong', {text: '④ ⑥으로'})]),
        ]),
      );

      return {
        update(t) {
          const phaseIndex = phases.findLastIndex(({start}) => t >= start);
          const phase = phases[phaseIndex];
          const previous = phases[Math.max(0, phaseIndex - 1)];
          const blend = phaseIndex === 0 ? 0 : B.ease.inOut(B.prog(t, phase.start, phase.end));
          const pose = Object.fromEntries(Object.keys(neutral).map(key => [key, B.lerp(previous.pose[key], phase.pose[key], blend)]));
          current.set(pose);
          const now = measure(current.points);
          const values = deltas(now, base);
          const paths = drawGuides(now, base);
          
          // Label follows the figure: switch only once the new pose is mostly reached, fading through the switch.
          const shown = phaseIndex > 0 && blend < .55 ? previous : phase;
          if (action.textContent !== shown.label) action.textContent = shown.label;
          action.style.opacity = phaseIndex === 0 ? 1 : B.clamp(Math.abs(blend - .55) / .2);
          progress.style.transform = `scaleX(${B.prog(t, 0, 1620)})`;
          registration.style.opacity = 1 - B.tween(t, 1520, 2100, 0, 1);
          const registered = B.tween(t, 2100, 2700, 0, 1);
          legend.style.opacity = registered;
          reference.g.style.opacity = B.tween(t, 1540, 2180, 0, .64);
          const restored = B.tween(t, 17400, 18000, 0, 1);

          rows.forEach(({row, plot, bar, tip}, index) => {
            const value = values[index];
            const magnitude = Math.abs(value);
            const level = B.clamp(magnitude / scales[index]);
            const emphasis = B.prog(level, .12, .5);
            const position = B.clamp(value / scales[index], -1, 1) * 46;
            row.style.setProperty('--features-emphasis', `${emphasis * 22}%`);
            row.classList.toggle('features-row-on', emphasis > .5);
            plot.style.opacity = B.lerp(.42, 1, registered);
            bar.style.left = `${50 + Math.min(0, position)}%`;
            bar.style.width = `${Math.abs(position)}%`;
            tip.style.left = `${50 + position}%`;
            tip.style.opacity = registered;
            tip.style.setProperty('--features-change', `${B.prog(level, 0, .08) * 100}%`);
            tip.style.setProperty('--features-restored', `${restored * 100}%`);
            B.attr(guides[index], {
              d: paths[index],
              opacity: B.tween(level, .08, .4, 0, 1),
            });
          });
        },
      };
    },
  });
})();
