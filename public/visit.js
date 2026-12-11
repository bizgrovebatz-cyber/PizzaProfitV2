// Visit form helpers: live score and stars, failed-item hints, photo marks,
// and one section at a time on phones. The form still works without this file.
(() => {
  const form = document.querySelector('form.visit-form');
  const head = document.querySelector('.visit-head');
  if (!form || !head) return;

  const CRITICAL = Number(head.dataset.critical) || 10;
  const FAILS = { critical: 'found', iowa: 'fail', focus: 'work' };
  const starsFor = (s) => (s >= 90 ? 5 : s >= 80 ? 4 : s >= 70 ? 3 : s >= 60 ? 2 : s >= 50 ? 1 : 0);

  const valueOf = (item) => {
    const checked = item.querySelector('.answers input:checked');
    return checked ? checked.value : '';
  };

  function refresh() {
    let raw = 0;
    let criticals = 0;
    let answered = 0;
    let total = 0;
    let pass = 0;
    let fail = 0;
    let priorityFail = 0;
    for (const item of form.querySelectorAll('.item[data-section]')) {
      const section = item.dataset.section;
      const v = valueOf(item);
      let failed = false;
      if (section === 'oa') {
        total++;
        if (v !== '') {
          answered++;
          raw += Number(v) || 0;
          failed = Number(v) < Number(item.dataset.max);
        }
      } else if (section === 'iowa') {
        total++;
        if (v !== '') answered++;
        failed = v === FAILS.iowa;
        if (v === 'pass') pass++;
        if (failed) {
          fail++;
          if (item.querySelector('.tag.lvl-P')) priorityFail++;
        }
      } else if (section === 'critical') {
        if (v === 'found') criticals++;
        failed = v === FAILS.critical;
      } else if (FAILS[section]) {
        failed = v === FAILS[section];
      }
      item.classList.toggle('failed', failed);
    }
    for (const el of form.querySelectorAll('[data-sec-score]')) {
      const sec = el.closest('.visit-sec');
      let got = 0;
      for (const item of sec.querySelectorAll('.item[data-section="oa"]')) got += Number(valueOf(item)) || 0;
      el.textContent = got;
    }
    const score = Math.max(0, raw - CRITICAL * criticals);
    const type = head.dataset.type || 'full';
    const pointsTotal = Number(head.dataset.total) || 0;
    let big = score;
    let right;
    let passed;
    if (type === 'quick') {
      const pct = pointsTotal ? Math.round((score / pointsTotal) * 100) : 0;
      passed = pct >= 70;
      right = `${pct}%${passed ? '' : ' · under 70%'}`;
    } else if (type === 'fse') {
      big = pass;
      passed = priorityFail === 0;
      right = `${fail} failed${priorityFail ? ' · Priority' : ''}`;
    } else {
      const stars = starsFor(score);
      passed = score >= 70;
      right = `${stars} star${stars === 1 ? '' : 's'}${passed ? '' : ' · FAIL'}`;
    }
    head.querySelector('[data-score]').textContent = big;
    const starsEl = head.querySelector('[data-stars]');
    starsEl.textContent = right;
    starsEl.classList.toggle('fail', !passed);
    const summary = head.querySelector('[data-summary]');
    if (summary) summary.textContent = `${answered} of ${total} answered${criticals ? ` · ${criticals} critical (−${CRITICAL * criticals})` : ''}`;
    const bar = head.querySelector('[data-progress]');
    if (bar) bar.style.width = `${total ? Math.round((answered / total) * 100) : 0}%`;
  }

  form.addEventListener('change', (e) => {
    const input = e.target;
    if (input.type === 'file') {
      input.closest('.camera')?.classList.toggle('has', input.files.length > 0);
      return;
    }
    refresh();
  });

  // Phones: one section at a time with Back and Next.
  const sections = [...form.querySelectorAll('.visit-sec')];
  const where = head.querySelector('[data-where]');
  const kind = where ? where.textContent : '';
  const phone = window.matchMedia('(max-width: 899px)');
  let current = 0;

  function show(i, scroll) {
    current = Math.max(0, Math.min(sections.length - 1, i));
    sections.forEach((sec, n) => {
      sec.classList.toggle('current', n === current);
      sec.open = true;
      const back = sec.querySelector('.step-nav .back');
      const next = sec.querySelector('.step-nav .next');
      if (back) back.hidden = n === 0;
      if (next) next.hidden = n === sections.length - 1;
    });
    if (where) where.textContent = phone.matches ? `Section ${current + 1} of ${sections.length} · ${sections[current].dataset.title}` : kind;
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setMode() {
    form.classList.toggle('stepper', phone.matches);
    show(current, false);
  }

  form.addEventListener('click', (e) => {
    const btn = e.target.closest('.step-nav button');
    if (!btn) return;
    show(current + (btn.classList.contains('next') ? 1 : -1), true);
  });

  // Jump to the section that has a problem after a failed finish.
  const firstFailed = form.querySelector('.item.failed');
  if (document.querySelector('.flash.error') && firstFailed) current = sections.indexOf(firstFailed.closest('.visit-sec'));

  phone.addEventListener('change', setMode);
  setMode();
  refresh();
})();
