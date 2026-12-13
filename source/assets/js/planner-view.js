/* global module */
const PlannerView = (() => {
  const meals = typeof module === 'undefined' ? PlannerMeals : require('./planner-meals.js');
  'use strict';

  function select(db, sql) {
    const statement = db.prepare(sql);
    try {
      const rows = [];
      while (statement.step()) rows.push(statement.getAsObject());
      return rows;
    } finally {
      statement.free();
    }
  }

  function readPlanner(db) {
    const unsupported = 'Unsupported planner schema. Refresh the page or ask for an updated planner export.';
    const version = select(db, 'PRAGMA user_version')[0]?.user_version;
    if (![1, 2, 3, 4].includes(version)) throw new Error(unsupported);
    try {
      const fields = 'id, title, location, notes, confirmed, starts_at_utc, ends_at_utc, end_date_exclusive';
      const events = version >= 3 ? select(db, `SELECT ${fields}, date, kind${version === 4 ? ', meal_json' : ''} FROM events`) :
        select(db, `SELECT ${fields}, COALESCE(start_date, date(starts_at_utc, '+9 hours')) AS date,
          'event' AS kind FROM events`);
      const slots = version === 2 ? select(db, `SELECT date, slot AS kind, label AS title, confirmed,
        NULL AS id, NULL AS location, NULL AS notes, NULL AS starts_at_utc, NULL AS ends_at_utc,
        NULL AS end_date_exclusive FROM daily_slots`) : [];
      return {
        events: events.concat(slots).map(({ meal_json, ...event }) => meal_json ? { ...event, meal: JSON.parse(meal_json) } : event),
        todos: select(db, 'SELECT id, title, notes, due_date, completed_at_utc, difficulty FROM todos'),
        ...(version === 4 ? { mealWeeks: select(db, 'SELECT monday, plan_json FROM meal_weeks').map(row => ({ ...JSON.parse(row.plan_json), monday: row.monday })) } : {}),
      };
    } catch {
      throw new Error(unsupported);
    }
  }

  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const midnightUtc = (date) => new Date(`${date}T00:00:00Z`);
  // Date-only ranges use calendar days, independent of the viewer's time zone.
  const lastAllDay = (event) => new Date(midnightUtc(event.end_date_exclusive).getTime() - 86400000);
  const shortDate = new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });

  function localDateKey(timeZone) {
    const formatter = new Intl.DateTimeFormat('en', {
      calendar: 'iso8601', numberingSystem: 'latn', timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
    });
    return (date) => {
      const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
      return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
    };
  }

  const japanZone = 'Asia/Tokyo';
  const plannerDay = localDateKey(japanZone);
  const formatDate = (date) => shortDate.format(midnightUtc(date));
  const formatTime = new Intl.DateTimeFormat(undefined, { timeZone: japanZone, hour: 'numeric', minute: '2-digit' });

  function groupEvents(events, firstDay) {
    const groups = new Map();
    for (const event of events) {
      const start = event.date;
      // An exclusive end at midnight does not occupy the following day.
      let last = start;
      if (event.end_date_exclusive) last = lastAllDay(event).toISOString().slice(0, 10);
      if (event.ends_at_utc) last = plannerDay(new Date(Date.parse(event.ends_at_utc) - 1));
      if (last < firstDay) continue;
      const date = start < firstDay ? firstDay : start;
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date).push(event);
    }
    const timeOrder = (event) => event.end_date_exclusive ? 0 : event.starts_at_utc ? 2 : 1;
    for (const entries of groups.values()) {
      entries.sort((a, b) => timeOrder(a) - timeOrder(b) ||
        compare(a.starts_at_utc || a.date, b.starts_at_utc || b.date) || a.id - b.id);
    }
    return groups;
  }

  function sortTodos(todos) {
    return {
      open: todos.filter(t => !t.completed_at_utc).sort((a, b) => Number(!a.due_date) - Number(!b.due_date) ||
        compare(a.due_date, b.due_date) || a.id - b.id),
      completed: todos.filter(t => t.completed_at_utc).sort((a, b) =>
        compare(b.completed_at_utc, a.completed_at_utc) || a.id - b.id),
    };
  }

  const slotLabels = new Map([['work_departure', 'Leave for work'], ['lunch', 'Lunch'], ['dinner', 'Dinner']]);
  const compactDate = new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric',
  });

  function shiftDate(date, days) {
    const day = midnightUtc(date);
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
  }

  function eventTime(event) {
    if (event.end_date_exclusive) {
      const finalDay = lastAllDay(event);
      if (finalDay.getTime() === midnightUtc(event.date).getTime()) return 'All day';
      return `All day · ${formatDate(event.date)} – ${shortDate.format(finalDay)}`;
    }
    if (!event.starts_at_utc) return null;
    const start = new Date(event.starts_at_utc);
    if (!event.ends_at_utc) return formatTime.format(start);
    const end = new Date(event.ends_at_utc);
    const startDay = event.date;
    const endDay = plannerDay(end);
    if (startDay === endDay) return `${formatTime.format(start)} – ${formatTime.format(end)}`;
    return `${formatDate(startDay)}, ${formatTime.format(start)} – ${formatDate(endDay)}, ${formatTime.format(end)}`;
  }

  function appendLinkedText(content, text, node) {
    const parts = text.split(/(https?:\/\/[^\s<>"'、。・]+)/iu);
    for (const [index, part] of parts.entries()) {
      if (!part) continue;
      if (index % 2 && URL.canParse(part)) {
        const link = node('a', part);
        link.href = part;
        link.target = '_blank';
        link.rel = 'noreferrer noopener';
        content.append(link);
      } else {
        content.append(node('span', part));
      }
    }
  }

  function appendEventNotes(event, node, triggerParent, dialogParent = triggerParent) {
    if (!event.notes) return;
    const button = node('button', 'Notes', 'planner-badge planner-notes-button');
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'dialog');
    const dialog = node('dialog', null, 'planner-notes-dialog');
    dialog.setAttribute('aria-label', `Notes for ${event.title}`);
    const content = node('p', null, 'planner-notes');
    appendLinkedText(content, event.notes, node);
    const close = node('button', 'Close', 'planner-badge planner-notes-close');
    close.type = 'button';
    close.autofocus = true;
    close.addEventListener('click', () => dialog.close());
    button.addEventListener('click', () => dialog.showModal());
    dialog.append(node('h3', event.title), content, close);
    triggerParent.append(button);
    dialogParent.append(dialog);
  }

  function renderEventRow(events, node) {
    const row = node('tr', null, 'planner-event-row');
    const cell = node('td');
    cell.colSpan = slotLabels.size + 1;
    const list = node('ul', null, 'planner-list planner-day-events');
    for (const event of events) {
      const item = node('li', null, 'planner-day-event');
      const heading = node('div', null, 'planner-item-heading');
      const slot = slotLabels.get(event.kind);
      const time = eventTime(event);
      if (time) heading.append(node('span', time, 'planner-event-time'));
      if (slot) heading.append(node('span', slot, 'planner-badge'));
      heading.append(node('strong', event.title),
        node('span', event.confirmed ? 'Confirmed' : 'Prospective', event.confirmed ? 'planner-badge planner-positive' : 'planner-badge'));
      item.append(heading);
      if (event.location) item.append(node('p', event.location, 'planner-meta'));
      appendEventNotes(event, node, heading, item);
      list.append(item);
    }
    cell.append(list);
    row.append(cell);
    return row;
  }

  function mealCalendarRows(snapshot) {
    const annotations = new Map();
    const weeks = new Map();
    function add(date, text) {
      if (!annotations.has(date)) annotations.set(date, []);
      annotations.get(date).push(text);
    }
    for (const event of [...snapshot.events].sort((a, b) => compare(a.date, b.date))) {
      if (!event.meal) continue;
      const monday = meals.monday(event.date);
      if (!weeks.has(monday)) weeks.set(monday, []);
      weeks.get(monday).push(event.meal);
    }
    for (const week of snapshot.mealWeeks || []) {
      if (week.pickleBatch) add(week.monday, `Pickle batch for this week: ${week.pickleBatch}`);
      if (week.notes) add(week.monday, `Meal planning notes: ${week.notes}`);
      if (!weeks.has(week.monday)) weeks.set(week.monday, []);
      if (week.buy) weeks.get(week.monday).unshift({ buy: week.buy });
      for (const [key, gate] of Object.entries(meals.gates(week.monday, week.gates))) {
        if (!gate) continue;
        const target = meals.monday(gate.date) === week.monday ? '' : ` · for week of ${formatDate(week.monday)}`;
        add(gate.date, `${meals.labels[key]}${gate.time ? ` · ${gate.time} JST` : ''}${target}`);
      }
    }
    for (const [monday, details] of weeks) {
      const buys = meals.shopping(details);
      if (buys.length) add(monday, `This week’s shopping: ${buys.join(' · ')}`);
    }
    return annotations;
  }

  function dinnerDisclosure(plan, label, node) {
    const status = meals.statuses[plan.meal.status];
    const button = node('button', status ? `${label} · ${status}` : label, 'planner-meal-toggle');
    const row = node('tr', null, 'planner-meal-details');
    row.id = `planner-meal-${plan.date}`;
    row.hidden = true;
    button.type = 'button';
    button.setAttribute('aria-controls', row.id);
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      row.hidden = !row.hidden;
      button.setAttribute('aria-expanded', String(!row.hidden));
    });
    const cell = node('td');
    cell.colSpan = slotLabels.size + 1;
    const list = node('dl');
    for (const [key, heading] of Object.entries(meals.fields)) {
      if (!plan.meal[key]) continue;
      const value = key === 'status' ? status : key === 'buy' ? plan.meal.buy.join(' · ') : plan.meal[key];
      if (!value) continue;
      const item = node('dd');
      appendLinkedText(item, value, node);
      list.append(node('dt', heading), item);
    }
    cell.append(list);
    row.append(cell);
    return { button, row };
  }

  function renderDailyPlan(snapshot, today, node) {
    const bySlot = new Map();
    for (const event of snapshot.events) {
      if (slotLabels.has(event.kind)) bySlot.set(`${event.date}/${event.kind}`, event);
    }
    const first = shiftDate(today, -6);
    const last = shiftDate(today, 14);
    const eventsByDate = groupEvents(snapshot.events, first);
    const mealRows = mealCalendarRows(snapshot);
    const panel = node('section', null, 'planner-panel');
    panel.append(node('h2', 'Daily plan'), node('p', 'Japan time (JST)', 'planner-meta'));
    const table = node('table', null, 'planner-days');
    const header = node('thead');
    const headings = node('tr');
    for (const label of ['Date', ...slotLabels.values()]) {
      const cell = node('th', label);
      cell.scope = 'col';
      headings.append(cell);
    }
    header.append(headings);
    table.append(header);

    function appendDay(date) {
      const body = node('tbody');
      const row = node('tr', null, date < today ? 'planner-day-past' : date === today ? 'planner-day-today' : '');
      const dateLabel = date.slice(0, 4) === today.slice(0, 4) ? compactDate.format(midnightUtc(date)) : formatDate(date);
      const heading = node('th', date === today ? `Today · ${dateLabel}` : dateLabel);
      heading.scope = 'rowgroup';
      row.append(heading);
      let mealDetails;
      for (const slot of slotLabels.keys()) {
        const plan = bySlot.get(`${date}/${slot}`);
        const cell = node('td', null, date >= today && !plan?.confirmed ? 'planner-slot-warning' : '');
        if (!plan) {
          cell.textContent = 'Not decided';
        } else {
          const label = plan.starts_at_utc ? `${eventTime(plan)} · ${plan.title}` : plan.title;
          if (plan.meal) {
            mealDetails = dinnerDisclosure(plan, label, node);
            cell.append(mealDetails.button);
          } else if (plan.confirmed && !plan.location && !plan.notes) cell.textContent = label;
          else cell.append(node('span', label));
          if (!plan.confirmed) cell.append(node('small', 'Unconfirmed', 'planner-slot-status'));
          if (plan.location) cell.append(node('p', plan.location, 'planner-meta'));
          appendEventNotes(plan, node, cell);
        }
        row.append(cell);
      }
      body.append(row);
      if (mealDetails) body.append(mealDetails.row);
      if (mealRows.has(date)) {
        const mealRow = node('tr', null, 'planner-meal-reminders');
        const mealCell = node('td');
        mealCell.colSpan = slotLabels.size + 1;
        const list = node('ul');
        for (const text of mealRows.get(date)) {
          const item = node('li');
          appendLinkedText(item, text, node);
          list.append(item);
        }
        mealCell.append(list);
        mealRow.append(mealCell);
        body.append(mealRow);
      }
      const events = eventsByDate.get(date);
      if (events) body.append(renderEventRow(events, node));
      table.append(body);
      return heading;
    }
    for (let date = first; date <= last; date = shiftDate(date, 1)) appendDay(date);
    panel.append(table);

    const later = [...new Set([...snapshot.events.map(event => event.date), ...mealRows.keys()].filter(date => date > last))].sort();
    if (later.length) {
      const button = node('button', 'Show later dates', 'planner-show-later');
      button.type = 'button';
      button.addEventListener('click', () => {
        const [firstHeading] = later.map(appendDay);
        firstHeading.tabIndex = -1;
        firstHeading.focus();
        button.hidden = true;
      });
      panel.append(button);
    }
    return panel;
  }

  function renderPlanner(output, snapshot, now = new Date(), doc = document) {
    const today = plannerDay(now);
    function node(tag, text, className) {
      const element = doc.createElement(tag);
      if (text) element.textContent = text;
      if (className) element.className = className;
      return element;
    }
    const tasks = node('section', null, 'planner-panel');
    tasks.append(node('h2', 'To-dos'));
    const { open, completed } = sortTodos(snapshot.todos);
    const difficulty = { low: 'Low', med: 'Med', hard: 'Hard' };
    function taskList(entries, isComplete) {
      const list = node('ul', null, 'planner-list');
      for (const task of entries) {
        let meta = 'No due date';
        if (isComplete) meta = `Completed · ${formatDate(plannerDay(new Date(task.completed_at_utc)))}`;
        else if (task.due_date) meta = `${task.due_date < today ? 'Overdue' : 'Due'} · ${formatDate(task.due_date)}`;
        const item = node('li', null, 'planner-item');
        const heading = node('div', null, 'planner-item-heading');
        heading.append(node('strong', task.title), node('span', difficulty[task.difficulty], 'planner-badge'));
        item.append(heading, node('p', meta, 'planner-meta'));
        if (task.notes) item.append(node('p', task.notes, 'planner-notes'));
        list.append(item);
      }
      return list;
    }
    tasks.append(open.length ? taskList(open, false) : node('p', 'No open to-dos.', 'planner-empty'));
    if (completed.length) {
      const details = node('details', null, 'planner-completed');
      details.append(node('summary', `Completed (${completed.length})`), taskList(completed, true));
      tasks.append(details);
    }
    output.textContent = '';
    output.append(renderDailyPlan(snapshot, today, node), tasks);
  }

  return { readPlanner, groupEvents, sortTodos, renderPlanner };
})();

// The browser loads this as a deferred script; Node uses the same code in tests.
if (typeof module !== 'undefined') module.exports = PlannerView;
