BOOTH.scene({
  id: 'rf-train',
  part: 'RF 학습',
  duration: 24000,
  mount(root) {
    const B = BOOTH;
    const brand = 'var(--brand)';
    const bad = 'var(--bad)';
    const cool = 'var(--cool)';
    const ink3 = 'var(--ink3)';
    const line = 'var(--line)';
    const panels = [];

    const el = (tag, className, children) => B.el(tag, {class: className}, children);
    const label = (content, className = 'rf-train-label') => el('div', className, content);
    const num = value => el('strong', 'rf-train-number b-num', value);
    const card = (...children) => el('div', 'rf-train-card', children);
    const graphic = (width, height, children = []) =>
      B.svg('svg', {viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true'}, children);
    const path = (d, attrs = {}) => B.svg('path', {
      d, fill: 'none', stroke: 'currentColor', 'stroke-width': 3,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...attrs
    });
    const dot = (cx, cy, r, fill = 'currentColor') => B.svg('circle', {cx, cy, r, fill});
    const tree = () => B.svg('g', {}, [
      path('M0 -6V0 M-10 7V0H10V7', {'stroke-width': 2}),
      dot(0, -8, 3), dot(-10, 8, 3), dot(10, 8, 3)
    ]);

    function panel(start, end, title, sub, className) {
      const page = el('section', 'rf-train-page');
      B.caption(page, {title, sub});
      const content = el('div', `rf-train-content ${className}`);
      page.append(content);
      root.append(page);
      panels.push({page, start, end});
      return content;
    }

    function arrow() {
      return graphic(54, 28, [path('M10 14H42 M33 5L42 14L33 23')]);
    }

    const pipeline = panel(0, 7150, '<em>나무 120그루의 투표</em>로 이탈 확률을 구합니다',
      '앉은 높이 차이를 먼저 맞춘 뒤, 결정 트리들이 투표합니다', 'rf-train-pipeline');
    const vector = graphic(148, 239);
    const featureRand = B.rand(31);
    for (let i = 0; i < 6; i++) {
      const y = i * 39 + 22;
      const end = 51 + featureRand() * 87;
      vector.append(path(`M5 ${y}H143`, {stroke: line, 'stroke-width': 6}),
        path(`M5 ${y}H${end}`, {stroke: cool, 'stroke-width': 6}), dot(end, y, 6, cool));
    }
    const features = card(label('입력 특징'), el('div', 'rf-train-stat', [num('6'), '개']), vector);

    const calibration = graphic(220, 239);
    const calibrationTree = B.svg('g', {transform: 'translate(110 85) scale(4.6)', color: cool}, [tree()]);
    const levels = [-16, 5, -3].map((offset, i) => {
      const y = 165 + 24 * i;
      const guide = path(`M12 ${y}H208`, {stroke: line, 'stroke-dasharray': '5 9'});
      const point = dot(145, y + offset, 6, cool);
      calibration.append(guide, point);
      return {point, y, offset};
    });
    calibration.prepend(calibrationTree);
    const correction = card(label('세로 위치 보정'), label('앉은 높이 차이 맞춤', 'rf-train-minor'), calibration);
    correction.classList.add('rf-train-correction');

    const forest = graphic(540, 278);
    forest.classList.add('rf-train-forest');
    const voteRand = B.rand(47);
    const votes = Array.from({length: 120}, (_, i) => {
      const isDeviation = voteRand() < .64;
      const x = 22 + (i % 12) * 45;
      const y = 14 + Math.floor(i / 12) * 27;
      const glyph = B.svg('g', {transform: `translate(${x} ${y})`}, [tree()]);
      forest.append(glyph);
      return {glyph, isDeviation};
    });
    const classifier = card(
      label('분류 RF'), el('div', 'rf-train-stat', [num('120'), '그루', label('깊이 8', 'rf-train-chip')]),
      forest,
      el('div', 'rf-train-legend', [
        label('바른', 'rf-train-key rf-train-key-good'),
        label('이탈', 'rf-train-key rf-train-key-bad')
      ])
    );

    const goodBar = el('div', 'rf-train-vote-good');
    const badBar = el('div', 'rf-train-vote-bad');
    const meter = el('div', 'rf-train-vote-meter', [goodBar, badBar]);
    const probability = card(label(['이탈 확률 ', el('span', 'b-num', 'p')]),
      el('div', 'rf-train-output', [
        label('예시 투표', 'rf-train-chip'), meter, label('이탈 표 ÷ 전체 표', 'rf-train-formula')
      ]));
    const links = [arrow(), arrow(), arrow()];
    pipeline.append(features, links[0], correction, links[1], classifier, links[2], probability);

    const data = panel(7150, 12250, '<em>사람 6명 · 촬영 40번</em>의 자료로 평가합니다',
      '촬영 안내에 따라 바른 자세와 이탈 자세를 번갈아 기록했습니다', 'rf-train-data');
    data.append(el('div', 'rf-train-dataset-stats', [
      card(el('div', 'rf-train-stat', [num('6'), '명'])),
      card(el('div', 'rf-train-stat', [num('40'), '회 촬영'])),
      card(el('div', 'rf-train-stat', [num('17,641'), '프레임']))
    ]));
    const splitGood = el('div', 'rf-train-split-good', [label('바른 자세', 'rf-train-split-name'), el('strong', 'b-num', '9,079')]);
    const splitBad = el('div', 'rf-train-split-bad', [label('이탈 자세', 'rf-train-split-name'), el('strong', 'b-num', '8,562')]);
    const frameSplit = card(
      label('프레임마다 바른 / 이탈 표시'),
      el('div', 'rf-train-split', [splitGood, splitBad]),
      label('자세 시도 222번 · 프레임 하나가 학습 예제 하나', 'rf-train-minor')
    );
    frameSplit.classList.add('rf-train-split-card');
    data.append(frameSplit);

    const validation = panel(12250, 20550, '<em>한 사람을 통째로 빼고</em> 시험합니다',
      '나머지 5명으로 학습하고, 사람을 바꾸며 6번 반복합니다', 'rf-train-validation');
    const cohorts = graphic(1100, 510);
    const cohortLabel = (x, y, text, color) => B.svg('text', {
      x, y, text, fill: color, 'font-size': 32, 'font-weight': 700
    });
    cohorts.append(
      B.svg('rect', {x: 34, y: 31, width: 1032, height: 208, rx: 18, fill: 'var(--bg)', stroke: line, 'stroke-width': 2}),
      cohortLabel(65, 87, '학습 · 5명', brand),
      B.svg('rect', {x: 350, y: 351, width: 400, height: 132, rx: 18, fill: 'var(--bg)', stroke: cool, 'stroke-width': 2}),
      cohortLabel(510, 429, '시험 · 1명', cool)
    );
    const people = Array.from({length: 6}, (_, i) => {
      const x = 128 + i * 168;
      const y = 162;
      const slot = B.svg('rect', {
        x: x - 53, y: y - 52, width: 106, height: 106, rx: 16,
        fill: 'none', stroke: ink3, 'stroke-width': 2, 'stroke-dasharray': '5 7'
      });
      const person = B.svg('g', {}, [
        B.svg('rect', {x: -53, y: -52, width: 106, height: 106, rx: 16, fill: 'var(--panel)', stroke: 'currentColor', 'stroke-width': 2}),
        dot(0, -16, 15),
        path('M-30 30V24Q-30 7 0 7Q30 7 30 24V30Z', {fill: 'currentColor', stroke: 'none'})
      ]);
      cohorts.append(slot);
      return {slot, person, x, y};
    });
    people.forEach(({person}) => cohorts.append(person));
    const splitCard = card(cohorts);
    splitCard.classList.add('rf-train-cohorts');

    const folds = Array.from({length: 6}, () => el('span', 'rf-train-fold'));
    const warning = card(
      label('학습·시험 중복 방지', 'rf-train-chip rf-train-warning'),
      el('div', 'rf-train-identity', [
        el('div', 'rf-train-stat', [num('13'), '이름 그룹']),
        arrow(),
        el('div', 'rf-train-stat', [num('6'), '실제 사람'])
      ]),
      label('같은 사람이 학습·시험에 섞이지 않게', 'rf-train-warning-copy'),
      el('div', 'rf-train-folds', folds)
    );
    warning.classList.add('rf-train-validation-note');
    validation.append(splitCard, warning);

    const importance = panel(20550, 24000, '<em>고개 높이</em>를 가장 많이 봅니다',
      '코와 어깨선 사이의 높이', 'rf-train-importance');
    const diagram = graphic(700, 500);
    const figure = B.figure(diagram, {x: 314, y: 282, size: .73, dotColor: ink3});
    const measure = path('', {stroke: brand, 'stroke-width': 5});
    const guides = path('', {stroke: brand, 'stroke-dasharray': '7 8'});
    const noseMarker = dot(0, 0, 5, brand);
    figure.g.before(guides);
    diagram.append(measure, noseMarker);
    const weightBar = el('span', 'rf-train-weight-fill');
    const weightCard = card(label('특징 중요도'), num('0.475'),
      el('div', 'rf-train-weight-track', weightBar), label('6개 특징 중 1위', 'rf-train-rank'));
    weightCard.classList.add('rf-train-weight');
    importance.append(card(diagram), weightCard);

    function updatePipeline(t) {
      const corrected = B.tween(t, 1050, 3100, 0, 1);
      levels.forEach(({point, y, offset}) => point.setAttribute('cy', y + offset * (1 - corrected)));
      const voteProgress = B.tween(t, 2800, 5650, 0, votes.length + 2);
      let good = 0;
      let badVotes = 0;
      votes.forEach(({glyph, isDeviation}, i) => {
        const count = B.clamp((voteProgress - i) / 2.5);
        glyph.setAttribute('color', isDeviation ? bad : brand);
        glyph.setAttribute('opacity', B.lerp(.16, 1, count));
        badVotes += isDeviation ? count : 0;
        good += isDeviation ? 0 : count;
      });
      goodBar.style.width = `${100 * good / votes.length}%`;
      badBar.style.width = `${100 * badVotes / votes.length}%`;
      [650, 1500, 2800].forEach((start, i) => {
        links[i].style.color = B.tween(t, start, start + 550, 0, 1) > .5 ? brand : ink3;
      });
    }

    function updateData(t) {
      const grow = B.tween(t, 7900, 10200, 0, 1, 'out');
      splitGood.style.width = `${grow * 9079 / 17641 * 100}%`;
      splitBad.style.width = `${grow * 8562 / 17641 * 100}%`;
      splitGood.style.opacity = splitBad.style.opacity = B.prog(t, 7900, 8300);
    }

    function updateValidation(t) {
      people.forEach(({person, slot, x, y}, i) => {
        const start = 12750 + i * 1120;
        const outward = B.prog(t, start, start + 390);
        const returned = i < people.length - 1 ? B.prog(t, start + 780, start + 1120) : 0;
        const position = outward - returned;
        // Clear the training row before crossing, then enter the test box beside its label.
        const belowRow = B.tween(position, 0, .32, y, 294);
        const horizontal = B.tween(position, .32, .72, x, 429);
        const intoTest = B.tween(position, .72, 1, 0, 123);
        person.setAttribute('transform', `translate(${horizontal} ${belowRow + intoTest})`);
        person.setAttribute('color', position > .15 ? cool : brand);
        slot.setAttribute('opacity', position);
        folds[i].classList.toggle('rf-train-fold-done', t >= start + 390);
        folds[i].classList.toggle('rf-train-fold-on', position > .15);
      });
    }

    function updateImportance(t) {
      const progress = B.tween(t, 20950, 23050, 0, 1);
      figure.set({drop: .56 * progress});
      const nose = figure.points[0];
      const shoulderY = (figure.points[7].y + figure.points[8].y) / 2;
      const x = 475;
      guides.setAttribute('d', `M${nose.x + 8} ${nose.y}H${x} M${figure.points[7].x + 8} ${shoulderY}H${x}`);
      measure.setAttribute('d', `M${x - 10} ${nose.y}H${x + 10} M${x} ${nose.y}V${shoulderY} M${x - 10} ${shoulderY}H${x + 10}`);
      B.attr(noseMarker, {cx: nose.x, cy: nose.y});
      weightBar.style.transform = `scaleX(${progress})`;
    }

    const renderers = [updatePipeline, updateData, updateValidation, updateImportance];
    return {
      update(t) {
        panels.forEach(({page, start, end}, i) => {
          const entering = B.tween(t, start, start + 460, 0, 1, 'out');
          const leaving = end === 24000 ? 1 : B.tween(t, end - 300, end, 1, 0);
          const opacity = entering * leaving;
          page.style.opacity = opacity;
          page.style.visibility = opacity > 0 ? 'visible' : 'hidden';
          page.style.transform = `translateY(${(1 - entering) * 16}px)`;
          if (opacity > 0) renderers[i](t);
        });
      }
    };
  }
});
