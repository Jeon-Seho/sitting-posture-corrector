BOOTH.scene({
  id: 'judge', part: '판정', duration: 22000,
  mount(root) {
    const B = BOOTH;
    const threshold = .7;
    const hold = 3000;
    const briefRise = 1900;
    const reset = 3500;
    const sustainedRise = 6500;
    const confirmed = sustainedRise + hold;
    const showReminderTimer = confirmed + 900;
    const reminded = 15300;
    const recovery = 17500;
    const recovered = recovery + hold;
    const timelineEnd = 21200;

    B.caption(root, {
      title: '자세 이탈은 <em>3초 지속</em>되면 알립니다',
      sub: '점수 0.7을 기준으로 이탈과 복귀를 확인합니다',
    });

    const postureState = B.el('span', {class: 'judge-state'});
    const camera = B.svg('svg', {viewBox: '0 0 472 228', class: 'judge-camera', 'aria-hidden': 'true'});
    const figure = B.figure(camera, {x: 236, y: 146, size: .44, dotColor: 'var(--judge-pose-color)'});
    const preview = B.el('div', {class: 'judge-card judge-preview'}, [
      B.el('div', {class: 'judge-preview-header'}, [B.el('span', {text: '예시 자세'}), postureState]),
      camera,
    ]);

    const ringShape = {cx: 84, cy: 84, r: 72, fill: 'none', 'stroke-width': 10};
    const ringFill = B.svg('circle', {
      ...ringShape, class: 'judge-ring-fill', pathLength: 1, 'stroke-dasharray': 1,
      transform: 'rotate(-90 84 84)',
    });
    const ring = B.svg('svg', {viewBox: '0 0 168 168', 'aria-hidden': 'true'}, [
      B.svg('circle', {...ringShape, stroke: 'var(--line)'}), ringFill,
    ]);
    const seconds = B.el('span', {class: 'judge-seconds b-num'});
    const timerLabel = B.el('div', {class: 'judge-timer-label'});
    const timer = B.el('div', {class: 'judge-timer'}, [
      B.el('div', {class: 'judge-dial'}, [ring, B.el('div', {class: 'judge-time'}, [seconds, '초'])]),
      timerLabel,
    ]);

    const icons = {
      waiting: 'M5 12h4l3-5 3 10 3-5h3',
      reset: 'M4 10a8 8 0 1 1 1 8M4 5v5h5',
      bell: 'M18 8a6 6 0 0 0-12 0c0 6-2 7-3 9h18c-1-2-3-3-3-9M10 21h4',
      check: 'm5 12 4 4L19 6',
    };
    const eventPath = B.svg('path', {fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round'});
    const eventIcon = B.svg('svg', {viewBox: '0 0 24 24', 'aria-hidden': 'true'}, [eventPath]);
    const eventTitle = B.el('div', {class: 'judge-event-title'});
    const eventDetail = B.el('div', {class: 'judge-event-detail'});
    const event = B.el('div', {class: 'judge-event'}, [
      B.el('div', {class: 'judge-event-body'}, [
        B.el('div', {class: 'judge-event-icon'}, [eventIcon]),
        B.el('div', {}, [eventTitle, eventDetail]),
      ]),
    ]);
    const decision = B.el('div', {class: 'judge-card judge-decision'}, [timer, event]);

    // The only threshold crossings are the four scripted transitions. Noise stays on the same side.
    function scoreAt(t) {
      const rise = B.tween(t, briefRise - 850, briefRise + 850, 0, 1);
      const fall = B.tween(t, reset - 850, reset + 850, 0, 1);
      const slump = B.tween(t, sustainedRise - 950, sustainedRise + 950, 0, 1);
      const straighten = B.tween(t, recovery - 1000, recovery + 1000, 0, 1);
      const offset = 2 * (rise - fall + slump - straighten) - 1;
      return threshold + offset * (.19 + .035 * B.noise(t / 630, 7));
    }

    const chart = B.svg('svg', {viewBox: '0 0 1728 342', class: 'judge-chart', role: 'img',
      'aria-label': '0.7 기준선과 이탈·재알림·복귀 시점이 표시된 예시 점수 그래프'});
    const left = 154;
    const right = 1656;
    const top = 76;
    const middle = 160;
    const bottom = 245;
    const xAt = t => B.lerp(left, right, t / timelineEnd);
    const yAt = score => middle - (score - threshold) * 290;
    const bandStart = xAt(confirmed);
    const bandWidth = xAt(reminded) - bandStart;
    const band = B.svg('g');
    band.append(
      B.svg('rect', {x: bandStart, y: top, width: bandWidth, height: bottom - top, rx: 10, class: 'judge-compressed-band'}),
      B.svg('text', {x: bandStart + bandWidth / 2, y: 52, 'text-anchor': 'middle',
        class: 'judge-compressed-label', text: '60초 간격 · 시간 압축'}),
    );

    const revealedWidth = B.svg('rect', {x: left - 4, y: top, height: bottom - top});
    const plotWidth = right - left + 8;
    chart.append(B.svg('defs', {}, [
      B.svg('clipPath', {id: 'judge-progress'}, [revealedWidth]),
      B.svg('clipPath', {id: 'judge-above'}, [B.svg('rect', {x: left - 4, y: top, width: plotWidth, height: middle - top})]),
      B.svg('clipPath', {id: 'judge-below'}, [B.svg('rect', {x: left - 4, y: middle, width: plotWidth, height: bottom - middle})]),
    ]));

    chart.append(B.svg('text', {x: 35, y: 52, class: 'judge-chart-label', text: '예시 점수'}), band);
    for (const y of [top, middle, bottom]) {
      chart.append(B.svg('line', {x1: left, x2: right, y1: y, y2: y,
        class: y === middle ? 'judge-threshold-line' : 'judge-grid-line'}));
    }
    chart.append(
      B.svg('rect', {x: 34, y: middle - 30, width: 100, height: 60, rx: 12, class: 'judge-threshold-tag'}),
      B.svg('text', {x: 84, y: middle + 13, 'text-anchor': 'middle', class: 'judge-threshold-value b-num', text: '0.7'}),
      B.svg('text', {x: left, y: 299, class: 'judge-chart-label', text: '시간 →'}),
    );

    const trace = Array.from({length: timelineEnd / 25 + 1}, (_, i) => {
      const t = i * 25;
      return `${xAt(t).toFixed(2)},${yAt(scoreAt(t)).toFixed(2)}`;
    }).join(' ');
    chart.append(B.svg('g', {'clip-path': 'url(#judge-progress)'}, [
      B.svg('polyline', {points: trace, 'clip-path': 'url(#judge-below)', class: 'judge-trace judge-trace-good'}),
      B.svg('polyline', {points: trace, 'clip-path': 'url(#judge-above)', class: 'judge-trace judge-trace-bad'}),
    ]));

    const milestones = [
      [reset, '짧은 이탈', 'var(--ink3)'],
      [confirmed, '확정', 'var(--bad)'],
      [reminded, '재알림', 'var(--bad)'],
      [recovered, '복귀', 'var(--brand)'],
    ].map(([time, label, color]) => {
      const x = xAt(time);
      const y = yAt(scoreAt(time));
      const g = B.svg('g', {color}, [
        B.svg('line', {x1: x, x2: x, y1: y, y2: bottom + 12, class: 'judge-milestone-line'}),
        B.svg('circle', {cx: x, cy: y, r: 8, class: 'judge-milestone-dot'}),
        B.svg('text', {x, y: 299, 'text-anchor': 'middle', class: 'judge-milestone-label', text: label}),
      ]);
      chart.append(g);
      return {time, g};
    });

    const cursor = B.svg('g', {}, [B.svg('line', {y1: top, y2: bottom, class: 'judge-cursor-line'})]);
    const cursorDot = B.svg('circle', {r: 10, class: 'judge-cursor-dot'});
    cursor.append(cursorDot);
    chart.append(cursor);
    const content = B.el('div', {class: 'judge-content'}, [
      B.el('div', {class: 'judge-overview'}, [preview, decision]),
      B.el('div', {class: 'judge-card'}, [chart]),
    ]);
    root.append(content);

    const states = [
      {at: 0, posture: '바른 자세', tone: 'brand', time: 3, label: '판정 대기',
        icon: 'waiting', title: '알림 대기', detail: '기준 아래'},
      {at: briefRise, posture: '이탈 의심', tone: 'warn', time: 3, label: '이탈 확정까지', end: briefRise + hold,
        icon: 'waiting', title: '이탈 확인 중', detail: '기준 이상 유지'},
      {at: reset, posture: '바른 자세', tone: 'brand', time: 3, label: '타이머 초기화',
        icon: 'reset', title: '짧은 이탈', detail: '알림 없음'},
      {at: sustainedRise, posture: '이탈 의심', tone: 'warn', time: 3, label: '이탈 확정까지', end: confirmed,
        icon: 'waiting', title: '이탈 확인 중', detail: '기준 이상 유지'},
      {at: confirmed, posture: '이탈 확정', tone: 'bad', time: 3, label: '이탈 확정', progress: 1,
        icon: 'bell', title: '이탈 확정 · 알림', detail: '기준 이상 3초 지속'},
      {at: reminded, posture: '이탈 확정', tone: 'bad', time: 60, label: '재알림 간격', progress: 1,
        icon: 'bell', title: '재알림', detail: '같은 이탈이 계속됨'},
      {at: recovery, posture: '복귀 중', tone: 'warn', timerTone: 'brand', time: 3, label: '복귀까지', end: recovered,
        icon: 'waiting', title: '복귀 확인 중', detail: '기준 아래 유지'},
      {at: recovered, posture: '바른 자세', tone: 'brand', time: 3, label: '복귀 확인', progress: 1,
        icon: 'check', title: '복귀', detail: '기준 아래 3초 지속'},
    ];

    return {
      update(t) {
        const state = states.findLast(phase => t >= phase.at);
        const time = Math.min(t, timelineEnd);
        const score = scoreAt(time);
        const pose = B.clamp((score - threshold + .19) / .38);
        figure.set({drop: pose, lean: pose * .4, tilt: pose * .5, sink: pose * .25});
        preview.style.setProperty('--judge-pose-color', score >= threshold ? 'var(--bad)' : 'var(--brand)');
        postureState.style.setProperty('--judge-tone', `var(--${state.tone})`);
        postureState.textContent = state.posture;

        const duringReminder = t >= showReminderTimer && t < reminded;
        const progress = duringReminder ? B.prog(t, confirmed, reminded)
          : state.end ? B.prog(t, state.at, state.end) : state.progress ?? 0;
        timer.style.setProperty('--judge-tone', `var(--${state.timerTone ?? state.tone})`);
        ringFill.setAttribute('stroke-dashoffset', 1 - progress);
        seconds.textContent = duringReminder ? 60 : state.time;
        timerLabel.textContent = duringReminder ? '재알림 간격' : state.label;

        const enter = B.tween(t, state.at, state.at + 500, 0, 1, 'out');
        event.style.setProperty('--judge-tone', `var(--${state.tone})`);
        event.style.opacity = B.lerp(.42, 1, enter);
        event.style.transform = `translateY(${(1 - enter) * 9}px)`;
        eventPath.setAttribute('d', icons[state.icon]);
        eventTitle.textContent = state.title;
        eventDetail.textContent = state.detail;

        const x = xAt(time);
        revealedWidth.setAttribute('width', x - left + 4);
        cursor.setAttribute('transform', `translate(${x} 0)`);
        B.attr(cursorDot, {cy: yAt(score), fill: score >= threshold ? 'var(--bad)' : 'var(--brand)'});
        band.setAttribute('opacity', B.tween(t, confirmed, confirmed + 650, 0, 1, 'out'));
        milestones.forEach(({time: at, g}) => g.setAttribute('opacity', B.tween(t, at, at + 550, 0, 1, 'out')));
      },
    };
  },
});
