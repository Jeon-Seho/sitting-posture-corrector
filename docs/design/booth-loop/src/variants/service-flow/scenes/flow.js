/* One source for all chapters that replay the same recording. */
(() => {
  const B = BOOTH;
  const {baseline, events, frames, intervals, policy, registerStartMs, registerEndMs, summary} = window.BOOTH_DATA;
  const start = intervals[0].startMs, end = intervals[intervals.length - 1].endMs;
  const measured = intervals.filter(row => row.score != null);
  const firstAlert = events.find(event => event.kind === 'alert');
  const threshold = policy.threshold.toFixed(1);
  const seconds = (ms, digits = 1) => (ms / 1000).toFixed(digits);
  const clock = ms => {
    const sec = Math.floor(ms / 1000);
    return [Math.floor(sec / 60), sec % 60].map(n => String(n).padStart(2, '0')).join(':');
  };
  const displayTask = {neutral: '바른 자세', deviation: '이탈 자세'};
  const el = (tag, name, kids = [], attrs = {}) => B.el(tag, {class: 'flow-' + name, ...attrs}, kids);
  const number = (text = '') => B.el('strong', {class: 'flow-number b-num', text});
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

  document.title = '바른자세 · 서비스 사용 흐름';
  document.getElementById('brand').replaceChildren('바른자세', B.el('small', {text: '카메라에서 오늘 기록까지'}));

  // Find the most recent transition without relying on previous calls to update().
  function indexAt(rows, key, ms) {
    let low = 0, high = rows.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (rows[middle][key] <= ms) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }

  function sceneTime(t, duration, from, to) {
    return B.lerp(from, to, B.prog(t, 650, duration - 650));
  }

  function layout(root, title, sub, withClock = true) {
    B.caption(root, {title, sub});
    const content = el('div', 'content');
    const timestamp = el('span', 'timestamp b-num');
    root.append(content, el('div', 'footer', [
      el('span', 'source', ['실제 녹화 1회 재생']), withClock ? timestamp : null,
    ]));
    return {content, time: ms => setText(timestamp, '녹화 +' + clock(ms))};
  }

  function meter() {
    const fill = el('div', 'meter-fill');
    return {node: el('div', 'meter', [fill]), set: progress => { fill.style.width = B.clamp(progress) * 100 + '%'; }};
  }

  const edges = [[0, 1], [0, 2], [1, 2], [1, 3], [2, 4], [3, 5], [4, 6], [5, 6], [3, 7], [4, 8], [7, 8]];
  const centerX = (baseline[7][0] + baseline[8][0]) / 2;
  const centerY = (baseline[0][1] + (baseline[7][1] + baseline[8][1]) / 2) / 2;
  const poseScale = Math.min(2.4, 330 / (640 * Math.abs(baseline[7][0] - baseline[8][0])));

  function skeleton(svg, name) {
    const links = edges.map(() => B.svg('line'));
    const dots = baseline.map((_, i) => B.svg('circle', {r: i >= 7 ? 9 : 7}));
    const group = B.svg('g', {class: 'flow-' + name}, [...links, ...dots]);
    svg.append(group);
    return (points, shown = 9) => {
      group.style.display = points ? '' : 'none';
      if (!points) return;
      const screen = points.map(([x, y]) => [260 + (x - centerX) * 640 * poseScale, 215 + (y - centerY) * 480 * poseScale]);
      dots.forEach((dot, i) => {
        B.attr(dot, {cx: screen[i][0], cy: screen[i][1]});
        dot.style.display = i < shown ? '' : 'none';
      });
      links.forEach((line, i) => {
        const [a, b] = edges[i];
        B.attr(line, {x1: screen[a][0], y1: screen[a][1], x2: screen[b][0], y2: screen[b][1]});
        line.style.display = a < shown && b < shown ? '' : 'none';
      });
    };
  }

  function posePanel({reference = false} = {}) {
    const title = el('span', 'label', ['카메라에서 찾은 점']);
    const task = el('span', 'chip');
    const svg = B.svg('svg', {viewBox: '0 0 520 450', class: 'flow-pose-svg', 'aria-hidden': 'true'});
    svg.append(B.svg('path', {class: 'flow-brackets',
      d: 'M 44 85 V 48 H 81 M 439 48 H 476 V 85 M 44 365 V 402 H 81 M 439 402 H 476 V 365'}));
    if (reference) skeleton(svg, 'reference')(baseline);
    const draw = skeleton(svg, 'current');
    const message = el('div', 'pose-message');
    const node = el('section', 'card flow-pose', [
      el('div', 'card-head', [title, task]), el('div', 'pose-body', [svg, message]),
      el('p', 'subnote', [reference ? '초록 실선 현재 · 회색 점선 기준' : '카메라 영상은 저장하지 않습니다']),
    ]);
    return {node, title, show(points, guidedTask, shown = 9, empty = '측정 불가') {
      draw(points, shown);
      setText(task, guidedTask ? '안내: ' + displayTask[guidedTask] : '');
      task.hidden = !guidedTask;
      setText(message, points ? '' : empty);
    }};
  }

  function sampleAt(ms) {
    return frames[Math.max(0, indexAt(frames, 'ms', ms))];
  }

  function replayAt(ms) {
    const current = intervals[Math.max(0, indexAt(intervals, 'startMs', ms))];
    const latest = intervals[indexAt(intervals, 'endMs', ms)];
    const sample = current.task ? sampleAt(ms) : null;
    if (current.score == null) return {sample, row: current};
    if (latest?.score != null) return {sample, row: latest};
    return {sample, row: {state: 'reading'}};
  }

  B.scene({id: 'flow-camera', part: '카메라', duration: 9000, mount(root) {
    const {content} = layout(root, '카메라로 <em>몸의 점 9개</em>를 찾습니다', '코 · 양쪽 눈 · 귀 · 입꼬리 · 어깨', false);
    const pose = posePanel();
    const drawn = number();
    const videoIcon = B.svg('svg', {viewBox: '0 0 72 72', class: 'flow-camera-icon', 'aria-hidden': 'true'}, [
      B.svg('rect', {x: 9, y: 20, width: 39, height: 32, rx: 6}),
      B.svg('path', {d: 'M48 31 L63 23 V49 L48 41'}),
    ]);
    content.append(el('div', 'camera-grid', [
      el('section', 'card flow-camera', [el('div', 'label', ['카메라']), videoIcon,
        el('strong', 'headline', ['영상에서 점 찾기'])]),
      el('div', 'arrow', ['→'], {'aria-hidden': 'true'}),
      pose.node,
      el('section', 'card flow-camera', [el('div', 'label', ['자세를 읽는 입력']), drawn,
        el('strong', 'headline', ['좌표만 사용'])]),
    ]));
    return {update(t) {
      const shown = Math.round(B.tween(t, 850, 3100, 0, 9, 'out'));
      const ms = sceneTime(t, 9000, registerStartMs, registerEndMs);
      pose.show(sampleAt(ms).points, null, shown);
      setText(drawn, shown + '점');
    }};
  }});

  B.scene({id: 'flow-register', part: '기준 등록', duration: 10000, mount(root) {
    const {content, time} = layout(root, '측정할 때마다 <em>내 기준 자세</em>를 등록합니다', '바르게 앉은 동안 모은 점의 평균을 내 기준으로 씁니다');
    const pose = posePanel(), value = number(), bar = meter();
    const state = el('strong', 'headline'), sampleLabel = el('p', 'subnote');
    content.append(el('div', 'split', [pose.node, el('section', 'card flow-focus', [
      el('div', 'label', ['기준 자세 등록']), state, el('div', 'register-value', [value]), bar.node, sampleLabel,
    ])]));
    return {update(t) {
      const ms = registerStartMs + B.clamp(t - 650, 0, registerEndMs - registerStartMs);
      const completed = ms >= registerEndMs;
      pose.show(completed ? baseline : sampleAt(ms).points, 'neutral');
      setText(pose.title, completed ? '저장된 평균 좌표' : '등록 중인 좌표');
      setText(state, completed ? '등록 완료' : '바른 자세 유지');
      setText(value, seconds(Math.min(ms - registerStartMs, registerEndMs - registerStartMs)) + '초');
      setText(sampleLabel, completed ? '이 측정의 기준 좌표 9점' : '약 3초 동안 점을 모읍니다');
      bar.set(B.prog(ms, registerStartMs, registerEndMs));
      time(ms);
    }};
  }});

  const featureNames = ['고개 높이', '좌우 치우침', '어깨 기울기', '얼굴 세로 길이', '어깨 높이', '어깨폭 비'];
  const featureFrom = firstAlert ? Math.max(start, firstAlert.ms - 3500) : start;
  const featureTo = Math.min(end, featureFrom + 9500);
  const featureScale = featureNames.map((_, i) => Math.max(.01,
    ...measured.filter(row => row.endMs >= featureFrom && row.startMs <= featureTo).map(row => Math.abs(row.features[i]))));

  B.scene({id: 'flow-features', part: '특징 6개', duration: 16000, mount(root) {
    const {content, time} = layout(root, '지금 자세와 기준 자세의 <em>차이 6개</em>를 읽습니다', '고개와 어깨가 얼마나 움직였는지 숫자로 바꿉니다');
    const pose = posePanel({reference: true});
    const rows = featureNames.map(label => {
      const value = el('span', 'delta-value b-num');
      const delta = el('span', 'delta-fill');
      const node = el('div', 'feature-row', [el('span', 'label', [label]), el('div', 'delta', [delta]), value]);
      return {node, value, delta};
    });
    content.append(el('div', 'split', [pose.node, el('section', 'card flow-features', [
      el('div', 'label', ['자세 특징 · 지금 − 기준']), ...rows.map(row => row.node),
    ])]));
    return {update(t) {
      const ms = sceneTime(t, 16000, featureFrom, featureTo);
      const {sample, row} = replayAt(ms);
      pose.show(sample?.points, sample?.task);
      rows.forEach(({value, delta}, i) => {
        const v = row.features?.[i];
        const width = v == null ? 0 : Math.abs(v) / featureScale[i] * 50;
        delta.style.left = (v < 0 ? 50 - width : 50) + '%';
        delta.style.width = width + '%';
        setText(value, v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(3));
      });
      time(ms);
    }};
  }});

  function chart(id, from, to, zoom = null) {
    const width = 900, height = 280, pad = 18;
    const x = value => (value - from) / (to - from) * width;
    const [low, high] = zoom ?? [0, 1];
    const middle = zoom ? (low + high) / 2 : policy.threshold;
    const y = value => pad + (1 - (value - low) / (high - low)) * (height - pad * 2);
    const cutoff = B.svg('rect', {x: 0, y: 0, width: 0, height});
    const clip = B.svg('clipPath', {id: id + '-clip'}, [cutoff]);
    const svg = B.svg('svg', {viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none',
      class: 'flow-chart-svg', 'aria-hidden': 'true'},
      [B.svg('defs', {}, [clip])]);
    const chartRows = intervals.filter(row => row.endMs > from && row.startMs < to);
    for (const row of chartRows) {
      if (row.score == null) svg.append(B.svg('rect', {
        x: Math.max(0, x(row.startMs)), y: 0, height,
        width: Math.min(width, x(row.endMs)) - Math.max(0, x(row.startMs)), class: 'flow-gap',
      }));
    }
    for (const level of [high, middle, low]) {
      svg.append(B.svg('line', {x1: 0, x2: width, y1: y(level), y2: y(level),
        class: !zoom && level === policy.threshold ? 'flow-threshold' : 'flow-gridline'}));
    }
    function trace(key) {
      let path = '', connected = false;
      for (const row of chartRows) {
        if (row[key] == null) { connected = false; continue; }
        const right = Math.min(width, x(row.endMs)).toFixed(2);
        const atY = y(row[key]).toFixed(2);
        path += connected ? `H${right}V${atY}` : `M${right},${atY}`;
        connected = true;
      }
      return B.svg('path', {d: path, class: 'flow-trace flow-trace-' + key});
    }
    const raw = zoom ? trace('score') : null;
    const smooth = trace('ema');
    svg.append(B.svg('g', {'clip-path': `url(#${id}-clip)`}, raw ? [raw, smooth] : [smooth]));
    const cursor = B.svg('line', {x1: 0, x2: 0, y1: 0, y2: height, class: 'flow-cursor'});
    svg.append(cursor);
    const key = el('div', 'axis-labels b-num', ['+' + clock(from), '+' + clock(to)].map(t => el('span', 'axis-time', [t])));
    const labels = [high, middle, low].map(level => el('span',
      !zoom && level === policy.threshold ? 'axis-threshold' : 'axis-value', [level.toFixed(zoom ? 3 : 1)],
      {style: {top: y(level) / height * 100 + '%'}}));
    const node = el('div', zoom ? 'chart flow-chart-zoom' : 'chart', [el('div', 'axis-y b-num', labels), svg, key]);
    return {node, update(ms, blend = 1) {
      const at = B.clamp(x(ms), 0, width);
      cutoff.setAttribute('width', at);
      B.attr(cursor, {x1: at, x2: at});
      smooth.style.opacity = blend;
      if (raw) raw.style.opacity = 1 - blend * .42;
    }};
  }

  function scoreValue(score, digits = 2) {
    return score == null ? '—' : score.toFixed(digits);
  }

  const scoreFocus = measured.reduce((best, row) => Math.abs(row.score - row.ema) > Math.abs(best.score - best.ema) ? row : best);
  const lastBreak = intervals.slice(0, intervals.indexOf(scoreFocus)).reverse().find(row => row.score == null);
  const scoreFrom = Math.max(lastBreak?.endMs ?? start, scoreFocus.startMs - 2200);
  const scoreTo = Math.min(end, scoreFocus.endMs + 7000);
  const windowScores = measured.filter(row => row.endMs > scoreFrom && row.startMs < scoreTo)
    .flatMap(row => [row.score, row.ema]);
  const scoreLow = Math.min(.98, Math.floor(Math.min(...windowScores) * 100) / 100);
  const scoreHigh = Math.min(1, Math.max(scoreLow + .02, Math.ceil(Math.max(...windowScores) * 100) / 100));

  B.scene({id: 'flow-score', part: 'RF·평활', duration: 19000, mount(root) {
    const {content, time} = layout(root, 'RF 점수를 <em>평활</em>해 짧은 흔들림을 줄입니다', '특징 6개를 랜덤 포레스트(RF)에 넣어 이탈 점수를 구합니다');
    const graph = chart('flow-score', scoreFrom, scoreTo, [scoreLow, scoreHigh]);
    const raw = number(), smooth = number();
    const rawCard = el('div', 'reading flow-raw', [el('span', 'label', ['RF 점수']), raw]);
    const smoothCard = el('div', 'reading flow-smooth', [
      el('span', 'label', ['평활 점수']), smooth, el('span', 'subnote', ['EMA τ ' + seconds(policy.tauMs) + '초 · 임시 설정']),
    ]);
    content.append(el('section', 'card flow-score', [
      el('div', 'readings', [rawCard, el('div', 'arrow', ['→'], {'aria-hidden': 'true'}), smoothCard]),
      graph.node, el('div', 'chart-caption', ['점수 변화 확대 · 이탈 기준 ', threshold, '은 다음 장면에서 표시']),
    ]));
    return {update(t) {
      const ms = sceneTime(t, 19000, scoreFrom, scoreTo);
      const {row} = replayAt(ms);
      const blend = B.tween(t, 1700, 2800, 0, 1, 'out');
      setText(raw, scoreValue(row.score, 3));
      setText(smooth, blend > 0 ? scoreValue(row.ema, 3) : '—');
      smoothCard.style.opacity = .45 + blend * .55;
      graph.update(ms, blend);
      time(ms);
    }};
  }});

  const monitorLength = Math.round(B.clamp(end - start, 58000, 93000)) + 1300;
  const states = {
    normal: ['바른 자세', '이탈 기준 아래'],
    pending: ['이탈 확인 중', '기준 이상 지속 시간'],
    deviation: ['이탈 확정', '같은 이탈은 ' + seconds(policy.reminderMs, 0) + '초 간격으로 재알림'],
    recovering: ['복귀 확인 중', '기준 미만 지속 시간'],
    missing: ['측정 공백', '자세 전환에 녹화된 점이 없어요'],
    unmeasurable: ['측정 불가', '이 구간은 기록에서 제외해요'],
    reading: ['점수 받는 중', '첫 점수를 기다리는 중이에요'],
  };
  const eventLabels = {alert: '이탈 알림', reminder: '재알림', recovered: '복귀 확인', interrupted: '이탈 판정 중단'};
  const attention = events.filter(event => event.kind !== 'interrupted');

  B.scene({id: 'flow-monitor', part: '판정·알림', duration: monitorLength, mount(root) {
    const {content, time} = layout(root, '이탈이 <em>' + seconds(policy.holdMs, 0) + '초</em> 이어지면 알립니다',
      '평활 점수가 ' + threshold + ' 이상이면 이탈 확인 · 미만이면 바른 자세 또는 복귀 확인');
    const pose = posePanel();
    const graph = chart('flow-monitor', start, end);
    const value = number(), state = el('strong', 'headline'), detail = el('div', 'subnote');
    const reading = el('div', 'reading flow-smooth', [el('span', 'label', ['평활 점수']), value]);
    const timer = meter();
    const toast = el('div', 'toast');
    const status = el('div', 'monitor-status', [state, detail, timer.node]);
    const rule = el('section', 'card flow-monitor', [
      el('div', 'monitor-header', [status, reading]),
      el('div', 'chart-label', ['녹화 시간에 따른 점수']), graph.node,
      el('div', 'monitor-caption', ['음영 구간은 녹화 공백', toast]),
    ]);
    content.append(el('div', 'split', [pose.node, rule]));
    return {update(t) {
      const ms = sceneTime(t, monitorLength, start, end);
      const {sample, row} = replayAt(ms);
      const stateName = row.state;
      const [title, note] = states[stateName];
      const checking = stateName === 'pending' || stateName === 'recovering';
      const elapsed = stateName === 'recovering' ? row.recoveryMs : row.holdMs;
      const target = stateName === 'recovering' ? policy.recoveryMs : policy.holdMs;
      const event = attention[indexAt(attention, 'ms', ms)];
      const toastVisible = event && ms - event.ms < 2500;
      pose.show(sample?.points, sample?.task, 9, title);
      rule.dataset.state = stateName;
      setText(value, scoreValue(row.ema));
      setText(state, title);
      setText(detail, checking ? note + ' ' + seconds(elapsed) + ' / ' + seconds(target, 0) + '초' : note);
      timer.node.style.visibility = checking ? 'visible' : 'hidden';
      timer.set(checking ? elapsed / target : 0);
      toast.hidden = !toastVisible;
      if (toastVisible) {
        setText(toast, eventLabels[event.kind]);
        toast.dataset.kind = event.kind;
      }
      graph.update(ms);
      time(ms);
    }};
  }});

  const recovery = events.find(event => event.kind === 'recovered');
  const interruption = events.find(event => event.kind === 'interrupted');
  const resumed = measured.find(row => row.task === 'neutral' && row.state === 'normal'
    && row.startMs >= (interruption?.ms ?? start));
  const recoverFrom = recovery ? Math.max(start, recovery.ms - policy.recoveryMs - 600) : (resumed?.startMs ?? start);
  const recoverTo = Math.min(end, recoverFrom + 5600);

  B.scene({id: 'flow-return', part: '복귀', duration: 11000, mount(root) {
    const {content, time} = layout(root, '<em>다시 바르게</em> 앉으면 복귀를 확인합니다',
      '이탈 확정 뒤 평활 점수 ' + threshold + ' 미만이 ' + seconds(policy.recoveryMs, 0) + '초 지속되면 복귀');
    const pose = posePanel({reference: true}), value = number(), state = el('strong', 'headline');
    const detail = recovery ? '이 녹화에서 복귀 확정이 기록됐어요'
      : interruption ? '이 녹화는 자세 전환 공백에서 이탈 판정이 끝났어요'
      : '이 녹화에서 복귀 확정은 기록되지 않았어요';
    content.append(el('div', 'split', [pose.node, el('section', 'card flow-focus', [
      el('div', 'label', ['녹화 속 상태']), state, el('div', 'register-value', [value]),
      el('p', 'subnote', ['평활 점수']), el('p', 'return-note', [detail]),
    ])]));
    return {update(t) {
      const ms = sceneTime(t, 11000, recoverFrom, recoverTo);
      const {sample, row} = replayAt(ms);
      const recovered = recovery && ms >= recovery.ms && row.state === 'normal';
      pose.show(sample?.points, sample?.task, 9, states[row.state][0]);
      setText(value, scoreValue(row.ema));
      setText(state, recovered ? '복귀 확인' : states[row.state][0]);
      time(ms);
    }};
  }});

  B.scene({id: 'flow-today', part: '오늘 기록', duration: 14000, mount(root) {
    const {content} = layout(root, '오늘 기록에서 <em>자세 흐름</em>을 돌아봅니다', '한 번의 녹화에서 서비스 규칙으로 계산한 요약', false);
    const ratio = summary.measuredMs ? Math.round(summary.normalMs / summary.measuredMs * 100) : 0;
    const metrics = [
      ['측정 시간', seconds(summary.measuredMs) + '초', '판정할 수 있었던 시간'],
      ['바른 자세 비율', ratio + '%', '측정 시간 중 이탈 기준 미만'],
      ['알림 횟수', summary.alerts + '회', '이탈 확정과 재알림 합계'],
      ['가장 긴 이탈', seconds(summary.longestDeviationMs) + '초', '확정된 이탈의 시작부터 종료까지'],
    ];
    const cards = metrics.map(([label, value, detail]) => el('section', 'card flow-summary-card', [
      el('h2', 'label', [label]), number(value), el('p', 'subnote', [detail]),
    ]));
    content.append(el('div', 'summary', cards));
    return {update(t) {
      cards.forEach((card, i) => { card.style.opacity = B.tween(t, i * 130, 600 + i * 130, .35, 1, 'out'); });
    }};
  }});
})();
