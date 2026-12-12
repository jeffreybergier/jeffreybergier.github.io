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
    if (select(db, 'PRAGMA user_version')[0]?.user_version !== 1) throw new Error(unsupported);
    try {
      return {
        events: select(db, `SELECT id, title, location, notes, confirmed, starts_at_utc, ends_at_utc,
          start_date, end_date_exclusive FROM events`),
        todos: select(db, 'SELECT id, title, notes, due_date, completed_at_utc, difficulty FROM todos'),
      };
    } catch {
      throw new Error(unsupported);
    }
  }

  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const midnightUtc = (date) => new Date(`${date}T00:00:00Z`);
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

  function groupEvents(events, now, timeZone) {
    const dayOf = localDateKey(timeZone);
    const today = dayOf(now);
    const groups = new Map();
    for (const event of events) {
      if (event.start_date ? event.end_date_exclusive <= today : Date.parse(event.ends_at_utc) <= now.getTime()) continue;
      const start = event.start_date || dayOf(new Date(event.starts_at_utc));
      const groupDate = start < today ? today : start;
      if (!groups.has(groupDate)) groups.set(groupDate, []);
      groups.get(groupDate).push(event);
    }
    for (const entries of groups.values()) {
      entries.sort((a, b) => Number(!a.start_date) - Number(!b.start_date) ||
        compare(a.start_date || a.starts_at_utc, b.start_date || b.starts_at_utc) || a.id - b.id);
    }
    return [...groups].sort(([a], [b]) => compare(a, b));
  }

  function sortTodos(todos) {
    return {
      open: todos.filter(t => !t.completed_at_utc).sort((a, b) => Number(!a.due_date) - Number(!b.due_date) ||
        compare(a.due_date, b.due_date) || a.id - b.id),
      completed: todos.filter(t => t.completed_at_utc).sort((a, b) =>
        compare(b.completed_at_utc, a.completed_at_utc) || a.id - b.id),
    };
  }

  function renderPlanner(output, snapshot, now = new Date(),
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, doc = document) {
    const dayOf = localDateKey(timeZone);
    const today = dayOf(now);
    const formatTime = new Intl.DateTimeFormat(undefined, { timeZone, hour: 'numeric', minute: '2-digit' });
    const formatDate = (date) => shortDate.format(midnightUtc(date));
    function node(tag, text, className) {
      const element = doc.createElement(tag);
      if (text) element.textContent = text;
      if (className) element.className = className;
      return element;
    }
    function entry(list, title, badge, tone, meta, notes) {
      const item = node('li', null, 'planner-item');
      const heading = node('div', null, 'planner-item-heading');
      heading.append(node('strong', title), node('span', badge, `planner-badge ${tone || ''}`));
      item.append(heading, node('p', meta, 'planner-meta'));
      if (notes) item.append(node('p', notes, 'planner-notes'));
      list.append(item);
    }
    function eventTime(event) {
      if (event.start_date) {
        // Subtract one day in the date-only calendar, not in the viewer's zone.
        const finalDay = new Date(midnightUtc(event.end_date_exclusive).getTime() - 86400000);
        if (finalDay.getTime() === midnightUtc(event.start_date).getTime()) return 'All day';
        return `All day · ${formatDate(event.start_date)} – ${shortDate.format(finalDay)}`;
      }
      const start = new Date(event.starts_at_utc);
      const end = new Date(event.ends_at_utc);
      if (dayOf(start) === dayOf(end) && dayOf(start) >= today) {
        return `${formatTime.format(start)} – ${formatTime.format(end)}`;
      }
      return `${formatDate(dayOf(start))}, ${formatTime.format(start)} – ${formatDate(dayOf(end))}, ${formatTime.format(end)}`;
    }
    const agenda = node('section', null, 'planner-panel');
    agenda.append(node('h2', 'Agenda'), node('p', `Times shown in ${timeZone}`, 'planner-meta'));
    const groups = groupEvents(snapshot.events, now, timeZone);
    if (!groups.length) agenda.append(node('p', 'No upcoming events.', 'planner-empty'));
    for (const [day, events] of groups) {
      const list = node('ul', null, 'planner-list');
      for (const event of events) {
        const meta = event.location ? `${eventTime(event)} · ${event.location}` : eventTime(event);
        entry(list, event.title, event.confirmed ? 'Confirmed' : 'Prospective',
          event.confirmed ? 'planner-positive' : '', meta, event.notes);
      }
      agenda.append(node('h3', day === today ? `Today · ${formatDate(day)}` : formatDate(day)), list);
    }
    const tasks = node('section', null, 'planner-panel');
    tasks.append(node('h2', 'To-dos'));
    const { open, completed } = sortTodos(snapshot.todos);
    const difficulty = { low: 'Low', med: 'Med', hard: 'Hard' };
    function taskList(entries, isComplete) {
      const list = node('ul', null, 'planner-list');
      for (const task of entries) {
        let meta = 'No due date';
        if (isComplete) meta = `Completed · ${formatDate(dayOf(new Date(task.completed_at_utc)))}`;
        else if (task.due_date) meta = `${task.due_date < today ? 'Overdue' : 'Due'} · ${formatDate(task.due_date)}`;
        entry(list, task.title, difficulty[task.difficulty], '', meta, task.notes);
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
    output.append(agenda, tasks);
  }

  return { readPlanner, groupEvents, sortTodos, renderPlanner };
})();

// The browser loads this as a deferred script; Node uses the same code in tests.
if (typeof module !== 'undefined') module.exports = PlannerView;
