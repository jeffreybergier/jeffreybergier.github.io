/* global module */
const PlannerView = (() => {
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
    if (version !== 1 && version !== 2) throw new Error(unsupported);
    try {
      return {
        events: select(db, `SELECT id, title, location, notes, confirmed, starts_at_utc, ends_at_utc,
          start_date, end_date_exclusive FROM events`),
        todos: select(db, 'SELECT id, title, notes, due_date, completed_at_utc, difficulty FROM todos'),
        dailySlots: version === 2 ? select(db, 'SELECT date, slot, label, confirmed FROM daily_slots') : [],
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
      const start = event.start_date || plannerDay(new Date(event.starts_at_utc));
      // An exclusive end at midnight does not occupy the following day.
      const last = event.start_date ? lastAllDay(event).toISOString().slice(0, 10) :
        plannerDay(new Date(Date.parse(event.ends_at_utc) - 1));
      if (last < firstDay) continue;
      const date = start < firstDay ? firstDay : start;
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date).push(event);
    }
    for (const entries of groups.values()) {
      entries.sort((a, b) => Number(!a.start_date) - Number(!b.start_date) ||
        compare(a.start_date || a.starts_at_utc, b.start_date || b.starts_at_utc) || a.id - b.id);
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

  const slotColumns = [['work_departure', 'Leave for work'], ['lunch', 'Lunch'], ['dinner', 'Dinner']];
  const compactDate = new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric',
  });

  function shiftDate(date, days) {
    const day = midnightUtc(date);
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
  }

  function eventTime(event) {
    if (event.start_date) {
      const finalDay = lastAllDay(event);
      if (finalDay.getTime() === midnightUtc(event.start_date).getTime()) return 'All day';
      return `All day · ${formatDate(event.start_date)} – ${shortDate.format(finalDay)}`;
    }
    const start = new Date(event.starts_at_utc);
    const end = new Date(event.ends_at_utc);
    const startDay = plannerDay(start);
    const endDay = plannerDay(end);
    if (startDay === endDay) return `${formatTime.format(start)} – ${formatTime.format(end)}`;
    return `${formatDate(startDay)}, ${formatTime.format(start)} – ${formatDate(endDay)}, ${formatTime.format(end)}`;
  }

  function renderEventRow(events, node) {
    const row = node('tr', null, 'planner-event-row');
    const cell = node('td');
    cell.colSpan = slotColumns.length + 1;
    const list = node('ul', null, 'planner-list planner-day-events');
    for (const event of events) {
      const item = node('li', null, 'planner-day-event');
      const heading = node('div', null, 'planner-item-heading');
      heading.append(node('span', eventTime(event), 'planner-event-time'), node('strong', event.title),
        node('span', event.confirmed ? 'Confirmed' : 'Prospective', event.confirmed ? 'planner-badge planner-positive' : 'planner-badge'));
      item.append(heading);
      if (event.location) item.append(node('p', event.location, 'planner-meta'));
      if (event.notes) item.append(node('p', event.notes, 'planner-notes'));
      list.append(item);
    }
    cell.append(list);
    row.append(cell);
    return row;
  }

  function renderDailyPlan(snapshot, today, node) {
    const bySlot = new Map(snapshot.dailySlots.map(entry => [`${entry.date}/${entry.slot}`, entry]));
    const first = shiftDate(today, -6);
    const last = shiftDate(today, 14);
    const eventsByDate = groupEvents(snapshot.events, first);
    const panel = node('section', null, 'planner-panel');
    panel.append(node('h2', 'Daily plan'), node('p', 'Japan time (JST)', 'planner-meta'));
    const table = node('table', null, 'planner-days');
    const header = node('thead');
    const headings = node('tr');
    for (const label of ['Date', ...slotColumns.map(([, label]) => label)]) {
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
      for (const [slot] of slotColumns) {
        const plan = bySlot.get(`${date}/${slot}`);
        const cell = node('td', null, date >= today && !plan?.confirmed ? 'planner-slot-warning' : '');
        if (plan && !plan.confirmed) {
          cell.append(node('span', plan.label), node('small', 'Unconfirmed', 'planner-slot-status'));
        } else {
          cell.textContent = plan?.label ?? 'Not decided';
        }
        row.append(cell);
      }
      body.append(row);
      const events = eventsByDate.get(date);
      if (events) body.append(renderEventRow(events, node));
      table.append(body);
      return heading;
    }
    for (let date = first; date <= last; date = shiftDate(date, 1)) appendDay(date);
    panel.append(table);

    const later = [...eventsByDate.keys()].filter(date => date > last).sort();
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
