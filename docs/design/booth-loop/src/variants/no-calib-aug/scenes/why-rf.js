BOOTH.scene({
  id: 'why-rf', part: '왜 RF인가', duration: 22000,
  mount(root) {
    const B = BOOTH;
    const el = (tag, name, kids = [], attrs = {}) => B.el(tag, {class: `why-rf-${name}`, ...attrs}, kids);
    const chips = labels => el('ul', 'chips', labels.map(label => el('li', 'chip', [label])));
    const heading = label => el('h2', 'card-title', [label]);
    const reveal = (node, t, start, end) => {
      const progress = B.tween(t, start, end, 0, 1, 'out');
      node.style.opacity = progress;
      node.style.transform = `translateY(${(1 - progress) * 14}px)`;
    };

    const forecast = el('section', 'phase');
    const forest = el('section', 'phase');
    root.append(forecast, forest);

    B.caption(forecast, {
      title: 'LSTM으로 <em>0.3초 뒤 좌표</em>를 예측했습니다',
      sub: '움직이는 점의 다음 위치를 맞히는 실험',
    });

    const signal = B.svg('svg', {width: 548, height: 255, viewBox: '0 0 548 255', 'aria-hidden': 'true'});
    const observed = B.svg('path', {fill: 'none', stroke: 'var(--ink2)', 'stroke-width': 5, 'stroke-linecap': 'round'});
    const projected = B.svg('path', {fill: 'none', stroke: 'var(--cool)', 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-dasharray': '8 11'});
    const observedDot = B.svg('circle', {r: 9, fill: 'var(--ink2)'});
    const projectedDot = B.svg('circle', {r: 10, fill: 'var(--cool)'});
    signal.append(
      ...[55, 111, 167, 223].map(y => B.svg('path', {d: `M18 ${y}H530`, stroke: 'var(--line)', 'stroke-width': 2})),
      B.svg('path', {d: 'M381 26V224', stroke: 'var(--ink3)', 'stroke-width': 2, 'stroke-dasharray': '5 9'}),
      observed, projected, observedDot, projectedDot,
    );
    const signalKey = el('div', 'signal-key', [
      el('span', 'observed-key', ['관측 좌표']),
      el('span', 'projected-key', ['예측 좌표']),
    ]);
    const signalCard = el('div', 'card why-rf-signal-card', [heading('좌표 시계열 예시'), signal, signalKey]);

    const scores = [
      {name: 'LSTM', score: 0.0455, color: 'var(--violet)'},
      {name: '마지막 위치 그대로', note: '아무것도 안 함', score: 0.0448, color: 'var(--brand)', best: true},
      {name: '등속 예측', score: 0.0641, color: 'var(--ink3)'},
    ];
    const races = scores.map(({name, note, score, color, best}) => {
      const fill = el('div', 'race-fill', [], {style: {background: color}});
      const value = el('span', 'race-value b-num', [B.fmt(score, 4)], {style: {color}});
      const label = el('span', 'race-name', [name, note ? el('small', 'race-note', [note]) : null]);
      const row = el('div', 'race-row', [label, el('div', 'race-track', [fill]), value]);
      if (best) row.classList.add('why-rf-race-best');
      return {row, fill, value, score, best};
    });
    const raceCard = el('div', 'card', [
      el('div', 'card-header', [heading('좌표 예측 오차'), el('span', 'hint', ['↓ 작을수록 정확'])]),
      el('div', 'race-rows', races.map(race => race.row)),
    ]);
    const raceConclusion = el('p', 'race-conclusion', [], {html:
      '<b class="why-rf-lstm">LSTM</b>은 <b class="why-rf-idle">아무것도 안 한 방법</b>을 못 이겼습니다'});
    const reasons = ['자세 라벨 없는 좌표 예측', '사람 6~9명', '시간 처리는 판정기가 함'];
    const forecastChips = el('ul', 'chips', [
      el('li', 'chips-label', ['접은 이유']),
      ...reasons.map(label => el('li', 'chip', [label])),
    ]);
    const reasonChips = [...forecastChips.querySelectorAll('.why-rf-chip')];
    forecast.append(el('div', 'forecast-grid', [signalCard, raceCard]), raceConclusion, forecastChips);

    B.caption(forest, {
      title: 'RF는 <em>여러 결정 트리의 투표</em>로 판단합니다',
      sub: '한 프레임의 자세 특징을 숫자로 읽습니다',
    });
    const features = ['고개 높이', '좌우 치우침', '어깨 기울기', '얼굴 세로 길이', '어깨 높이', '어깨폭'];
    const inputs = features.map((name, index) => {
      const mark = el('i', 'feature-mark', [], {'aria-hidden': 'true'});
      mark.style.width = `${(B.noise(index, 23) + 1) * 27 + 13}px`;
      const row = el('li', 'feature', [name, el('span', 'feature-track', [mark])]);
      return {row, mark};
    });
    const featureCard = el('div', 'card', [heading('특징 6개'), el('ul', 'features', inputs.map(input => input.row))]);

    const verdicts = [true, false, true];
    const trees = verdicts.map((upright, index) => {
      const side = index === 1 ? 104 : 36;
      const end = index === 1 ? 121 : (index === 0 ? 19 : 53);
      const color = upright ? 'var(--brand)' : 'var(--bad)';
      const outline = B.svg('path', {d: 'M70 28L36 76 19 126 M36 76L53 126 M70 28L104 76 87 126 M104 76L121 126', fill: 'none', stroke: 'var(--line)', 'stroke-width': 4});
      const active = B.svg('path', {d: `M70 28L${side} 76 ${end} 126`, fill: 'none', stroke: color, 'stroke-width': 4});
      const nodes = [[70, 28], [36, 76], [104, 76], [19, 126], [53, 126], [87, 126], [121, 126]];
      const points = nodes.map(([cx, cy]) => B.svg('circle', {cx, cy, r: 9, fill: 'var(--bg2)', stroke: 'var(--ink3)', 'stroke-width': 3}));
      const terminal = B.svg('circle', {cx: end, cy: 126, r: 9, fill: color, stroke: color, 'stroke-width': 3});
      const tree = B.svg('svg', {width: 140, height: 150, viewBox: '0 0 140 150', 'aria-hidden': 'true'}, [outline, active, ...points, terminal]);
      const vote = el('span', upright ? 'vote-good' : 'vote-bad', [upright ? '바른' : '이탈']);
      return {tree, active, terminal, vote};
    });
    const treeCard = el('div', 'card why-rf-tree-card', [heading('결정 트리'), el('div', 'trees', trees.map(tree => tree.tree))]);
    const verdict = el('p', 'verdict', ['바른 자세']);
    const voteCard = el('div', 'card why-rf-vote-card', [
      heading('다수결'), el('div', 'votes', trees.map(tree => tree.vote)), verdict,
    ]);
    const arrow = () => el('span', 'arrow', ['→'], {'aria-hidden': 'true'});
    const toTrees = arrow();
    const toVotes = arrow();
    const forestChips = chips(['적은 데이터', 'CPU로 충분', '이유 설명 가능', '기존 RF 정확도 약 +0.10']);
    const forestConclusion = el('p', 'forest-conclusion', ['자세는 RF로, 지속 시간은 판정기로.']);
    forest.append(el('div', 'forest-grid', [featureCard, toTrees, treeCard, toVotes, voteCard]), forestChips, forestConclusion);

    function signalPoint(x) {
      return [x, 145 - 78 * Math.sin((x - 18) / 129) + 24 * B.noise((x - 18) / 66, 17)];
    }

    function drawSignal(path, dot, start, end, progress) {
      const stop = B.lerp(start, end, progress);
      const point = signalPoint(stop);
      const segments = Math.max(1, Math.ceil((stop - start) / 6));
      const points = Array.from({length: segments + 1}, (_, i) => signalPoint(B.lerp(start, stop, i / segments)));
      path.setAttribute('d', `M${points.map(pair => pair.join(',')).join(' L')}`);
      B.attr(dot, {cx: point[0], cy: point[1]});
    }

    return {
      update(t) {
        forecast.style.opacity = B.tween(t, 10600, 11200, 1, 0);
        forest.style.opacity = B.tween(t, 11200, 11800, 0, 1);
        forecast.style.visibility = t < 11200 ? 'visible' : 'hidden';
        forest.style.visibility = t >= 11200 ? 'visible' : 'hidden';

        const history = B.tween(t, 300, 2200, 0, 1);
        const future = B.tween(t, 2200, 3600, 0, 1);
        drawSignal(observed, observedDot, 20, 381, history);
        drawSignal(projected, projectedDot, 381, 515, future);
        const predictionOpacity = B.tween(t, 2200, 2700, 0, 1);
        projected.setAttribute('opacity', predictionOpacity);
        projectedDot.setAttribute('opacity', predictionOpacity);

        const run = B.tween(t, 1600, 4200, 0, 1);
        const scoreOpacity = B.tween(t, 3000, 3600, 0, 1);
        const crowned = B.tween(t, 4300, 4900, 0, 1, 'out');
        races.forEach(({row, fill, value, score, best}) => {
          fill.style.width = `${score * run / 0.0641 * 100}%`;
          value.style.opacity = scoreOpacity;
          if (best) row.style.setProperty('--why-rf-best', crowned);
        });
        reveal(raceConclusion, t, 4800, 5500);
        forecastChips.style.opacity = B.tween(t, 5800, 6200, 0, 1);
        reasonChips.forEach((chip, index) => reveal(chip, t, 6000 + index * 450, 6600 + index * 450));

        const p2 = 11400;
        reveal(featureCard, t, p2, p2 + 500);
        inputs.forEach(({row, mark}, index) => {
          const readAt = p2 + 250 + index * 135;
          reveal(row, t, readAt, readAt + 500);
          mark.style.transform = `scaleX(${B.tween(t, readAt, readAt + 1500, 0, 1)})`;
        });
        reveal(toTrees, t, p2 + 900, p2 + 1500);
        reveal(treeCard, t, p2 + 1000, p2 + 1600);
        trees.forEach(({active, terminal, vote}, index) => {
          const branchAt = p2 + 1600 + index * 900;
          active.setAttribute('opacity', B.tween(t, branchAt, branchAt + 1300, 0, 1));
          terminal.setAttribute('opacity', B.tween(t, branchAt + 800, branchAt + 1300, 0, 1));
          reveal(vote, t, branchAt + 1300, branchAt + 1900);
        });
        reveal(toVotes, t, p2 + 2600, p2 + 3200);
        reveal(voteCard, t, p2 + 2700, p2 + 3300);
        reveal(verdict, t, p2 + 5000, p2 + 5650);
        forestChips.querySelectorAll('.why-rf-chip').forEach((chip, index) =>
          reveal(chip, t, p2 + 5900 + index * 450, p2 + 6500 + index * 450));
        reveal(forestConclusion, t, p2 + 8000, p2 + 8700);
      },
    };
  },
});
