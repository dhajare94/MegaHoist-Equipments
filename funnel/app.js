'use strict';

// Paste the Apps Script web app /exec URL here. Leave empty to skip the sheet.
const LEADS_ENDPOINT = '';

const SAVE_FLOOR_MS = 900;
const POST_TIMEOUT_MS = 2500;
const FALLBACK_MS = 1500;

const MACHINE_LABEL = {
  cuplock: 'Cuplock scaffolding',
  rsp: 'Rope suspended platform (RSP)',
  hoist: 'Material hoist'
};

const PROJECT_COPY = {
  cuplock: {
    title: 'What is the scaffold for',
    lead: 'A new building, or facade work on one already up.',
    newHint: 'The scaffold goes up with the building',
    facadeHint: 'The scaffold is for the outside'
  },
  rsp: {
    title: 'What is the cradle for',
    lead: 'A new building, or facade work on one already up.',
    newHint: 'The cradle is for a building still going up',
    facadeHint: 'Painting, glazing, cleaning or repair'
  },
  hoist: {
    title: 'What is the hoist for',
    lead: 'A new building, or facade work on one already up.',
    newHint: 'The hoist is for a building still going up',
    facadeHint: 'The hoist is for work on the outside'
  }
};

const FLOOR_COPY = {
  cuplock: ['How many floors', 'The building the scaffold will stand on.'],
  rsp: ['How many floors', 'The building the cradle will run on.'],
  hoist: ['How many floors should it serve', 'Floors the hoist has to reach.']
};

const state = {
  machine: '',
  location: '',
  projectType: '',
  answers: { cuplock: {}, rsp: {}, hoist: {} }
};

const stack = ['hero'];
let view = 'hero';
let submitGen = 0;
let contactTried = false;

const form = document.getElementById('quote-form');
const continueBtn = document.getElementById('continue');
const continueLabel = document.getElementById('continue-label');
const actions = document.getElementById('actions');
const changeBtn = document.getElementById('change-machine');
const live = document.getElementById('live');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

function pageUrl() {
  return location.pathname + location.search;
}

function pause(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function flow(machine) {
  const head = [
    { id: 'location', label: 'Location' },
    { id: 'project', label: 'Work' }
  ];
  const tail = [{ id: 'contact', label: 'Contact' }];
  if (machine === 'cuplock') {
    return head.concat([{ id: 'floors', label: 'Floors' }, { id: 'duration', label: 'Time' }], tail);
  }
  if (machine === 'rsp') {
    return head.concat([
      { id: 'floors', label: 'Floors' },
      { id: 'task', label: 'Task' },
      { id: 'platforms', label: 'Platforms' }
    ], tail);
  }
  if (machine === 'hoist') {
    return head.concat([
      { id: 'floors', label: 'Floors' },
      { id: 'load', label: 'Load' },
      { id: 'duration', label: 'Time' }
    ], tail);
  }
  return head.concat(tail);
}

function answersFor(machine) {
  return (machine && state.answers[machine]) || {};
}

function groupValue(group) {
  const kind = group.dataset.kind;
  if (kind === 'location') return state.location;
  if (kind === 'project') return state.projectType;
  if (kind === 'detail') return answersFor(state.machine)[group.dataset.key] || '';
  return '';
}

function setGroupValue(group, value) {
  const kind = group.dataset.kind;
  if (kind === 'location') state.location = value;
  else if (kind === 'project') state.projectType = value;
  else if (kind === 'detail' && state.machine) {
    state.answers[state.machine][group.dataset.key] = value;
  }
}

function syncRadios() {
  document.querySelectorAll('[role="radiogroup"]').forEach(function (group) {
    const current = groupValue(group);
    const radios = group.querySelectorAll('[role="radio"]');
    let matched = false;
    radios.forEach(function (radio, index) {
      const on = current !== '' && radio.dataset.value === current;
      radio.setAttribute('aria-checked', on ? 'true' : 'false');
      radio.tabIndex = on ? 0 : -1;
      if (on) matched = true;
      if (!current && index === 0) radio.tabIndex = 0;
    });
    if (!matched && radios[0] && current === '') radios[0].tabIndex = 0;
  });
}

function detailLabel(machine, key) {
  if (key === 'floors') return machine === 'hoist' ? 'Floors to serve' : 'Building floors';
  if (key === 'duration') return 'Duration';
  if (key === 'task') return 'Facade work';
  if (key === 'platforms') return 'Platforms';
  if (key === 'load') return 'Load';
  return '';
}

function machineDetails(machine) {
  const answers = answersFor(machine);
  const parts = [];
  flow(machine).forEach(function (step) {
    const label = detailLabel(machine, step.id);
    if (label && answers[step.id]) parts.push(label + ': ' + answers[step.id]);
  });
  return parts.length ? parts.join('. ') + '.' : '';
}

function canContinue() {
  const answers = answersFor(state.machine);
  if (view === 'location') return !!state.location;
  if (view === 'project') return !!state.projectType;
  if (view === 'floors') return !!answers.floors;
  if (view === 'duration') return !!answers.duration;
  if (view === 'task') return !!answers.task;
  if (view === 'platforms') return !!answers.platforms;
  if (view === 'load') return !!answers.load;
  if (view === 'contact') return true;
  return false;
}

function setDocket(name, value) {
  const dd = document.querySelector('[data-docket="' + name + '"]');
  const row = dd.closest('[data-row]');
  const empty = !value;
  dd.textContent = empty ? '—' : value;
  dd.classList.toggle('is-empty', empty);
  row.classList.toggle('is-empty', empty);
}

function paintDocket() {
  setDocket('location', state.location);
  setDocket('project', state.projectType);
  setDocket('machine', state.machine ? MACHINE_LABEL[state.machine] : '');
  setDocket('details', machineDetails(state.machine));
  const any = !!(state.location || state.projectType || state.machine || machineDetails(state.machine));
  document.getElementById('docket').classList.toggle('is-blank', !any);
}

function paintProgress() {
  const steps = flow(state.machine);
  const list = document.getElementById('progress-list');
  const currentIndex = steps.findIndex(function (step) { return step.id === view; });
  const onThanks = view === 'thanks';
  const savingIndex = view === 'saving' ? steps.length - 1 : currentIndex;
  list.replaceChildren();
  steps.forEach(function (step, i) {
    const li = document.createElement('li');
    const done = onThanks || (savingIndex > -1 && i < savingIndex);
    const current = !onThanks && i === savingIndex;
    li.classList.toggle('is-done', done);
    li.classList.toggle('is-current', current);
    if (current) li.setAttribute('aria-current', 'step');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.step = step.id;
    btn.setAttribute('aria-label', 'Step ' + (i + 1) + ', ' + step.label);
    btn.disabled = !(done && view !== 'saving' && view !== 'thanks');
    const num = document.createElement('span');
    num.className = 'progress__n';
    const digit = document.createElement('span');
    digit.className = 'progress__num';
    digit.textContent = String(i + 1);
    const check = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    check.setAttribute('class', 'progress__check');
    check.setAttribute('viewBox', '0 0 16 16');
    check.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M3.5 8.5 6.5 11.5 12.5 4.5');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.5');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    check.appendChild(path);
    num.append(digit, check);
    const label = document.createElement('span');
    label.className = 'progress__l';
    label.textContent = step.label;
    btn.append(num, label);
    li.appendChild(btn);
    list.appendChild(li);
  });
}

function paintCopy() {
  const machine = state.machine;
  const project = PROJECT_COPY[machine];
  if (project) {
    document.getElementById('project-title').textContent = project.title;
    document.getElementById('project-lead').textContent = project.lead;
    document.getElementById('hint-new').textContent = project.newHint;
    document.getElementById('hint-facade').textContent = project.facadeHint;
  }
  const floors = FLOOR_COPY[machine];
  if (floors) {
    document.getElementById('floors-title').textContent = floors[0];
    document.getElementById('floors-lead').textContent = floors[1];
  }
  const serve = machine === 'hoist';
  document.getElementById('floors-building').hidden = serve;
  document.getElementById('floors-serve').hidden = !serve;
  const durationLead = document.getElementById('duration-lead');
  if (machine === 'hoist') durationLead.textContent = 'How long you need the hoist.';
  else durationLead.textContent = 'How long you need the scaffold.';
  const steps = flow(machine);
  const index = steps.findIndex(function (step) { return step.id === view; });
  const kicker = index >= 0 ? 'Step ' + (index + 1) + ' of ' + steps.length : '';
  document.querySelectorAll('[data-step-kicker]').forEach(function (el) {
    el.textContent = kicker;
  });
}

function buildPayload() {
  const machine = state.machine;
  const answers = answersFor(machine);
  return {
    name: document.getElementById('name').value.trim(),
    phone: normalizePhone(document.getElementById('phone').value),
    email: document.getElementById('email').value.trim(),
    company: '',
    location: state.location,
    projectType: state.projectType,
    machine: MACHINE_LABEL[machine] || '',
    height: '',
    floors: answers.floors || '',
    duration: answers.duration || '',
    startDate: '',
    machineDetails: machineDetails(machine),
    message: '',
    sourcePage: location.href
  };
}

function summaryLines(payload) {
  return [
    ['Name', payload.name],
    ['Phone', payload.phone],
    ['Email', payload.email],
    ['Location', payload.location],
    ['Project', payload.projectType],
    ['Machine', payload.machine],
    ['Details', payload.machineDetails]
  ].filter(function (row) { return row[1]; });
}

function whatsAppUrl(payload) {
  const lines = ['Hello MegaHoist, please quote this rental.', ''];
  summaryLines(payload).forEach(function (row) {
    lines.push(row[0] + ': ' + row[1]);
  });
  return 'https://wa.me/919152923698?text=' + encodeURIComponent(lines.join('\n'));
}

function fillSummary(payload) {
  const dl = document.getElementById('thanks-summary');
  dl.replaceChildren();
  summaryLines(payload).forEach(function (row) {
    const wrap = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = row[0];
    dd.textContent = row[1];
    wrap.append(dt, dd);
    dl.append(wrap);
  });
  document.getElementById('thanks-wa').href = whatsAppUrl(payload);
}

function paint() {
  const inFlow = view !== 'hero';
  document.getElementById('view-hero').hidden = inFlow;
  document.getElementById('wizard').hidden = !inFlow;
  document.querySelectorAll('#wizard .view').forEach(function (section) {
    section.hidden = section.id !== 'view-' + view;
  });
  actions.hidden = view === 'saving' || view === 'thanks';
  changeBtn.hidden = !inFlow || view === 'saving' || view === 'thanks';
  document.body.classList.toggle('is-flow', view !== 'hero');
  document.body.classList.toggle('is-contact', view === 'contact');
  document.getElementById('wizard').setAttribute('aria-busy', view === 'saving' ? 'true' : 'false');
  paintCopy();
  syncRadios();
  paintDocket();
  paintProgress();
  continueBtn.disabled = !canContinue();
  continueLabel.textContent = view === 'contact' ? 'Send on WhatsApp' : 'Continue';
  if (view === 'saving' || view === 'thanks') {
    const payload = buildPayload();
    fillSummary(payload);
    const meta = [state.machine ? MACHINE_LABEL[state.machine] : '', state.location].filter(Boolean);
    document.getElementById('saving-meta').textContent = meta.join(' · ');
  }
}

function enter(next) {
  const changed = next !== view;
  view = next;
  paint();
  if (!changed) return;
  const section = document.getElementById('view-' + next);
  if (section) {
    section.classList.remove('is-enter');
    void section.offsetWidth;
    section.classList.add('is-enter');
  }
  if (next === 'saving') {
    const bar = document.getElementById('saving-bar');
    bar.classList.remove('is-run');
    void bar.offsetWidth;
    bar.classList.add('is-run');
  }
  window.scrollTo(0, 0);
  if (next !== 'hero' && section) {
    const heading = section.querySelector('h2');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
      live.textContent = heading.textContent;
    }
  }
}

function navigate(next) {
  if (next === view) return;
  if (view === 'saving') submitGen += 1;
  stack.push(next);
  history.pushState({ view: next, stack: stack.slice() }, '', pageUrl());
  enter(next);
}

function jumpTo(target) {
  const index = stack.lastIndexOf(target);
  if (index < 0 || index >= stack.length - 1) return;
  history.go(index - (stack.length - 1));
}

function onContinue() {
  if (continueBtn.disabled) return;
  if (view === 'contact') {
    submitQuote();
    return;
  }
  const steps = flow(state.machine);
  const index = steps.findIndex(function (step) { return step.id === view; });
  if (index >= 0 && steps[index + 1]) navigate(steps[index + 1].id);
}

function pickMachine(id) {
  if (state.machine !== id) {
    state.location = '';
    state.projectType = '';
    state.answers = { cuplock: {}, rsp: {}, hoist: {} };
  }
  state.machine = id;
  navigate('location');
}

function normalizePhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2);
  else if (digits.length === 11 && digits.indexOf('0') === 0) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return '';
  return '+91' + digits;
}

function setFieldError(id, message) {
  const input = document.getElementById(id);
  const err = document.getElementById(id + '-error');
  if (!err) return;
  if (message) {
    input.setAttribute('aria-invalid', 'true');
    const described = id === 'phone' ? 'phone-hint ' + id + '-error' : id + '-error';
    input.setAttribute('aria-describedby', described);
    err.hidden = false;
    err.textContent = message;
  } else {
    input.removeAttribute('aria-invalid');
    if (id === 'phone') input.setAttribute('aria-describedby', 'phone-hint');
    else input.removeAttribute('aria-describedby');
    err.hidden = true;
    err.textContent = '';
  }
}

function validateContact(showErrors) {
  const name = document.getElementById('name').value.trim();
  const phone = normalizePhone(document.getElementById('phone').value);
  const email = document.getElementById('email').value.trim();
  let ok = true;
  if (!name) {
    ok = false;
    if (showErrors) setFieldError('name', 'Enter your name');
  } else if (showErrors) setFieldError('name', '');
  if (!phone) {
    ok = false;
    if (showErrors) setFieldError('phone', 'Enter a 10-digit mobile number');
  } else if (showErrors) setFieldError('phone', '');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    ok = false;
    if (showErrors) setFieldError('email', 'Check the email address');
  } else if (showErrors) setFieldError('email', '');
  return ok;
}

async function postLead(payload) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, POST_TIMEOUT_MS);
  try {
    await fetch(LEADS_ENDPOINT.trim(), {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  } catch (err) {
    /* Timeout, offline, or an opaque no-cors result. WhatsApp still opens. */
  } finally {
    clearTimeout(timer);
  }
}

async function submitQuote() {
  contactTried = true;
  if (!validateContact(true)) {
    const bad = form.querySelector('[aria-invalid="true"]');
    if (bad) bad.focus();
    return;
  }
  const payload = buildPayload();
  const url = whatsAppUrl(payload);
  const trap = document.getElementById('mh-hp');
  if (trap && trap.value.trim()) {
    navigate('thanks');
    return;
  }
  const gen = ++submitGen;
  navigate('saving');
  const endpoint = LEADS_ENDPOINT.trim();
  const pending = endpoint ? postLead(payload) : Promise.resolve();
  await Promise.all([pending, pause(SAVE_FLOOR_MS)]);
  if (gen !== submitGen) return;
  stack[stack.length - 1] = 'thanks';
  history.replaceState({ view: 'thanks', stack: stack.slice() }, '', pageUrl());
  window.location.href = url;
  window.setTimeout(function () {
    if (gen !== submitGen) return;
    if (document.visibilityState === 'hidden') return;
    enter('thanks');
  }, FALLBACK_MS);
}

document.addEventListener('click', function (event) {
  const radio = event.target.closest('[role="radio"]');
  if (!radio) return;
  const group = radio.closest('[role="radiogroup"]');
  if (!group || group.closest('[hidden]')) return;
  setGroupValue(group, radio.dataset.value);
  paint();
});

document.addEventListener('keydown', function (event) {
  const radio = event.target.closest && event.target.closest('[role="radio"]');
  if (radio && (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End')) {
    const group = radio.closest('[role="radiogroup"]');
    const items = Array.prototype.filter.call(group.querySelectorAll('[role="radio"]'), function (item) {
      return !item.closest('[hidden]');
    });
    const index = items.indexOf(radio);
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = items[(index + 1) % items.length];
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = items[(index - 1 + items.length) % items.length];
    else if (event.key === 'Home') next = items[0];
    else if (event.key === 'End') next = items[items.length - 1];
    if (!next) return;
    event.preventDefault();
    setGroupValue(group, next.dataset.value);
    paint();
    next.focus();
    return;
  }
  if (event.key === 'Escape') {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (view !== 'hero' && view !== 'saving' && stack.length > 1) {
      event.preventDefault();
      history.back();
    }
  }
});

document.querySelectorAll('.machine').forEach(function (card) {
  card.addEventListener('click', function () {
    pickMachine(card.dataset.machine);
  });
  card.addEventListener('pointermove', function (event) {
    if (reduceMotion.matches || !finePointer.matches) return;
    const rect = card.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    card.style.setProperty('--ry', (px * 4).toFixed(2) + 'deg');
    card.style.setProperty('--rx', (-py * 3).toFixed(2) + 'deg');
  });
  card.addEventListener('pointerleave', function () {
    card.style.setProperty('--ry', '0deg');
    card.style.setProperty('--rx', '0deg');
  });
});

document.querySelectorAll('[data-home]').forEach(function (link) {
  link.addEventListener('click', function (event) {
    event.preventDefault();
    if (view === 'hero') window.scrollTo(0, 0);
    else navigate('hero');
  });
});

changeBtn.addEventListener('click', function () {
  navigate('hero');
});

function goBack() {
  if (stack.length > 1) history.back();
}

document.getElementById('back').addEventListener('click', goBack);
document.getElementById('flow-back').addEventListener('click', goBack);

continueBtn.addEventListener('click', onContinue);

document.getElementById('progress-list').addEventListener('click', function (event) {
  const btn = event.target.closest('button');
  if (!btn || btn.disabled) return;
  jumpTo(btn.dataset.step);
});

form.addEventListener('submit', function (event) {
  event.preventDefault();
  if (view === 'contact') submitQuote();
});

form.addEventListener('keydown', function (event) {
  if (event.key === 'Enter' && event.target.tagName !== 'TEXTAREA') {
    event.preventDefault();
    if (view === 'contact') onContinue();
  }
});

form.addEventListener('input', function () {
  if (contactTried) validateContact(true);
});

document.getElementById('edit-answers').addEventListener('click', function () {
  if (stack.length > 1) history.back();
  else navigate('contact');
});

window.addEventListener('popstate', function (event) {
  const snap = event.state || { view: 'hero', stack: ['hero'] };
  const nextStack = snap.stack && snap.stack.length ? snap.stack : [snap.view || 'hero'];
  stack.splice(0, stack.length);
  nextStack.forEach(function (item) { stack.push(item); });
  submitGen += 1;
  enter(snap.view || 'hero');
});

history.replaceState({ view: 'hero', stack: ['hero'] }, '', pageUrl());
paint();
