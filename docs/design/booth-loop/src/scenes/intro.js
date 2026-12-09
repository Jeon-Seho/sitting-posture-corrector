/* intro — whole pipeline at a glance. Reference example of the scene contract. */
BOOTH.scene({
  id: 'intro', part: '한눈에 보기', duration: 11000,
  mount(root) {
    const B = BOOTH;
    B.caption(root, {title: '카메라 한 대로 <em>자세가 무너졌는지</em> 판단합니다', sub: '영상은 저장하지 않고, 몸의 점 9개만 숫자로 바꿔서 씁니다'});
    const svg = B.svg('svg', {width: 1920, height: 960, viewBox: '0 0 1920 960', style: 'position:absolute;inset:0'});
    root.append(svg);
    // camera frame with a person
    const cam = B.svg('rect', {x: 96, y: 300, width: 420, height: 520, rx: 28, fill: 'var(--bg2)', stroke: 'var(--line)', 'stroke-width': 3});
    svg.append(cam);
    const clip = B.svg('clipPath', {id: 'intro-cam'}, [B.svg('rect', {x: 96, y: 300, width: 420, height: 520, rx: 28})]);
    const camG = B.svg('g', {'clip-path': 'url(#intro-cam)'});
    svg.append(B.svg('defs', {}, [clip]), camG);
    const fig = B.figure(camG, {x: 306, y: 640, size: .82});
    const rec = B.svg('circle', {cx: 136, cy: 340, r: 10, fill: 'var(--bad)'});
    svg.append(rec);
    // pipeline steps
    const steps = ['점 9개', '특징 6개', 'RF 확률', '평활', '임계값', '3초 판정'];
    const sx = 640, sw = 190, gap = 18, sy = 500;
    const boxes = steps.map((s, i) => {
      const gx = sx + i * (sw + gap);
      const g = B.svg('g', {opacity: 0});
      g.append(B.svg('rect', {x: gx, y: sy, width: sw, height: 120, rx: 20, fill: 'var(--panel)', stroke: 'var(--line)', 'stroke-width': 3}));
      g.append(B.svg('text', {x: gx + sw / 2, y: sy + 72, 'text-anchor': 'middle', 'font-size': 32, 'font-weight': 700, fill: 'var(--ink)', text: s}));
      if (i < steps.length - 1) g.append(B.svg('path', {d: `M${gx + sw + 2},${sy + 60} l14,0`, stroke: 'var(--ink3)', 'stroke-width': 4}));
      svg.append(g); return g;
    });
    const pulse = B.svg('circle', {r: 12, fill: 'var(--brand)', cy: sy + 150});
    svg.append(pulse);
    const alert = B.el('div', {class: 'intro-alert'}, [B.el('b', {text: '자세 알림'}), ' 3초 넘게 기준에서 벗어났어요']);
    root.append(alert);
    return {
      update(t) {
        const slump = B.tween(t, 2000, 4500, 0, 1) - B.tween(t, 9200, 10500, 0, 1);
        fig.set({drop: slump * .8, lean: slump * .25, tilt: slump * .3});
        rec.setAttribute('opacity', Math.floor(t / 600) % 2 ? .3 : 1);
        boxes.forEach((g, i) => g.setAttribute('opacity', B.tween(t, 600 + i * 250, 1000 + i * 250, 0, 1)));
        const k = B.prog(t, 3000, 7800);
        pulse.setAttribute('cx', B.lerp(sx - 40, sx + 5 * (sw + gap) + sw / 2, B.ease.inOut(k)));
        pulse.setAttribute('opacity', B.window(t, 3000, 8000, 300));
        const a = B.window(t, 7800, 10800, 400);
        alert.style.opacity = a; alert.style.transform = `translateY(${(1 - a) * 20}px)`;
      }
    };
  }
});
