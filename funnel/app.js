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

const DETAIL_LEAD = {
  cuplock: 'Height or floors, the area, and how long you need the scaffold.',
  rsp: 'Height, how many cradles, the facade task, and duration.',
  hoist: 'Floors to serve, the load, and how long you need the hoist.'
};

const DETAIL_TITLE = {
  cuplock: 'About the scaffold',
  rsp: 'About the cradle',
  hoist: 'About the hoist'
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
const live = document.getElementById('live');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

function pageUrl() {
  return location.pathname + location.search;
}

function pause(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function groupValue(group) {
  const kind = group.dataset.kind;
  if (kind === 'location') return state.location;
  if (kind === 'project') return state.projectType;
  if (kind === 'machine') return state.machine;
  if (kind === 'detail') {
    const bag = state.answers[group.dataset.machine] || {};
    return bag[group.dataset.key] || '';
  }
  return '';
}

function setGroupValue(group, value) {
  const kind = group.dataset.kind;
  if (kind === 'location') state.location = value;
  else if (kind === 'project') state.projectType = value;
  else if (kind === 'machine') state.machine = value;
  else if (kind === 'detail') {
    state.answers[group.dataset.machine][group.dataset.key] = value;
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

function detailsComplete(machine) {
  if (!machine) return false;
  const groups = document.querySelectorAll('#detail-block [data-kind="detail"][data-machine="' + machine + '"]');
  if (!groups.length) return false;
  return Array.prototype.every.call(groups, function (group) {
    return !!state.answers[machine][group.dataset.key];
  });
}

function machineDetails(machine) {
  if (!machine) return '';
  const groups = document.querySelectorAll('#detail-block [data-kind="detail"][data-machine="' + machine + '"]');
  const parts = [];
  groups.forEach(function (group) {
    const value = state.answers[machine][group.dataset.key];
    if (!value) return;
    const labelId = group.getAttribute('aria-labelledby');
    const labelEl = labelId && document.getElementById(labelId);
    const label = labelEl ? labelEl.textContent.trim() : group.dataset.key;
    parts.push(label + ': ' + value);
  });
  return parts.length ? parts.join('. ') + '.' : '';
}

function canContinue() {
  if (view === 'location') return !!state.location;
  if (view === 'project') {
    if (!state.projectType) return false;
    if (state.machine) return detailsComplete(state.machine);
    return true;
  }
  if (view === 'machine') return !!state.machine;
  if (view === 'details') return detailsComplete(state.machine);
  if (view === 'contact') return true;
  return false;
}

function placeDetails() {
  const block = document.getElementById('detail-block');
  let slot = document.getElementById('detail-park');
  if (view === 'project' && state.machine) slot = document.getElementById('project-slot');
  else if (view === 'details') slot = document.getElementById('details-slot');
  if (block.parentElement !== slot) slot.appendChild(block);
  const show = slot.id !== 'detail-park';
  block.hidden = !show;
  block.querySelectorAll('fieldset[data-machine]').forEach(function (field) {
    field.hidden = field.dataset.machine !== state.machine;
  });
  const title = document.getElementById('detail-title');
  title.textContent = DETAIL_TITLE[state.machine] || 'A few details';
  title.hidden = view === 'details';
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
  const indexOf = { location: 0, project: 1, machine: 2, details: 2, contact: 3, saving: 3, thanks: 4 };
  const idx = indexOf[view];
  const items = document.querySelectorAll('.progress__list li');
  items.forEach(function (li, i) {
    const done = view === 'thanks' ? true : i < idx;
    const current = view !== 'thanks' && i === idx;
    li.classList.toggle('is-done', done);
    li.classList.toggle('is-current', current);
    if (current) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
    const btn = li.querySelector('button');
    const label = btn.querySelector('.progress__l').textContent;
    btn.setAttribute('aria-label', label);
    btn.disabled = !(done && view !== 'saving' && view !== 'thanks');
  });
  document.getElementById('progress-machine-label').textContent = view === 'details' ? 'Details' : 'Machine';
  const machineBtn = document.querySelector('[data-step="machine"]');
  machineBtn.setAttribute('aria-label', view === 'details' ? 'Details' : 'Machine');
}

function paintCopy() {
  const projectLead = document.getElementById('project-lead');
  if (state.machine) {
    const noun = { cuplock: 'scaffold', rsp: 'cradle', hoist: 'hoist' }[state.machine];
    projectLead.textContent = 'The kind of job, then a few questions on the ' + noun + '.';
  } else {
    projectLead.textContent = 'The kind of job. Machine questions come after you pick one.';
  }
  document.getElementById('machine-lead').textContent = state.machine
    ? 'Continue with this, or pick a different one.'
    : 'Pick the machine you want quoted.';
  document.getElementById('details-lead').textContent = DETAIL_LEAD[state.machine] || '';
}

function prettyDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const parts = iso.split('-');
  const month = months[Number(parts[1]) - 1];
  if (!month) return iso;
  return Number(parts[2]) + ' ' + month + ' ' + parts[0];
}

function buildPayload() {
  const machine = state.machine;
  const answers = (machine && state.answers[machine]) || {};
  return {
    name: document.getElementById('name').value.trim(),
    phone: normalizePhone(document.getElementById('phone').value),
    email: document.getElementById('email').value.trim(),
    company: document.getElementById('company').value.trim(),
    location: state.location,
    projectType: state.projectType,
    machine: MACHINE_LABEL[machine] || '',
    height: answers.height || '',
    floors: answers.floors || '',
    duration: answers.duration || '',
    startDate: document.getElementById('start-date').value,
    machineDetails: machineDetails(machine),
    message: document.getElementById('message').value.trim(),
    sourcePage: location.href
  };
}

function summaryLines(payload) {
  return [
    ['Name', payload.name],
    ['Phone', payload.phone],
    ['Email', payload.email],
    ['Company', payload.company],
    ['Location', payload.location],
    ['Project', payload.projectType],
    ['Machine', payload.machine],
    ['Details', payload.machineDetails],
    ['Start date', prettyDate(payload.startDate)],
    ['Message', payload.message]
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
  document.getElementById('wizard').setAttribute('aria-busy', view === 'saving' ? 'true' : 'false');
  placeDetails();
  syncRadios();
  paintDocket();
  paintProgress();
  paintCopy();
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
    const heading = section.querySelector('h1, h2');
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
  if (view === 'location') navigate('project');
  else if (view === 'project') navigate('machine');
  else if (view === 'machine') navigate(detailsComplete(state.machine) ? 'contact' : 'details');
  else if (view === 'details') navigate('contact');
  else if (view === 'contact') submitQuote();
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
  if (!group) return;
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

document.getElementById('start').addEventListener('click', function () {
  state.machine = '';
  navigate('location');
});

document.querySelectorAll('.machine').forEach(function (card) {
  card.addEventListener('click', function () {
    state.machine = card.dataset.machine;
    navigate('location');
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

document.getElementById('back').addEventListener('click', function () {
  if (stack.length > 1) history.back();
});

continueBtn.addEventListener('click', onContinue);

document.querySelectorAll('.progress__list button').forEach(function (btn) {
  btn.addEventListener('click', function () {
    if (btn.disabled) return;
    jumpTo(btn.dataset.step);
  });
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
