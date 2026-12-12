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

  function groupEvents(events, now, timeZone) {
    const dayOf = localDateKey(timeZone);
    const today = dayOf(now);
    const upcoming = new Map();
    const past = new Map();
    for (const event of events) {
      const end = event.start_date ? null : Date.parse(event.ends_at_utc);
      const ended = event.start_date ? event.end_date_exclusive <= today : end <= now.getTime();
      let groupDate;
      if (ended) {
        // An event ending at midnight does not occupy the following day.
        groupDate = event.start_date ? lastAllDay(event).toISOString().slice(0, 10) : dayOf(new Date(end - 1));
      } else {
        const start = event.start_date || dayOf(new Date(event.starts_at_utc));
        groupDate = start < today ? today : start;
      }
      const groups = ended ? past : upcoming;
      if (!groups.has(groupDate)) groups.set(groupDate, []);
      groups.get(groupDate).push(event);
    }
    function sortedGroups(groups, dateOrder) {
      for (const entries of groups.values()) {
        entries.sort((a, b) => Number(!a.start_date) - Number(!b.start_date) ||
          compare(a.start_date || a.starts_at_utc, b.start_date || b.starts_at_utc) || a.id - b.id);
      }
      return [...groups].sort(([a], [b]) => dateOrder * compare(a, b));
    }
    return { upcoming: sortedGroups(upcoming, 1), past: sortedGroups(past, -1) };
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
  const plannerDay = localDateKey('Asia/Tokyo');
  const compactDate = new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric',
  });

  function renderDailyPlan(slots, now, node) {
    const bySlot = new Map(slots.map(entry => [`${entry.date}/${entry.slot}`, entry]));
    const panel = node('section', null, 'planner-panel planner-daily');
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

    const body = node('tbody');
    const day = midnightUtc(plannerDay(now));
    day.setUTCDate(day.getUTCDate() - 6);
    for (let offset = -6; offset <= 14; offset++, day.setUTCDate(day.getUTCDate() + 1)) {
      const date = day.toISOString().slice(0, 10);
      const row = node('tr', null, offset < 0 ? 'planner-day-past' : offset === 0 ? 'planner-day-today' : '');
      const heading = node('th', `${offset === 0 ? 'Today · ' : ''}${compactDate.format(day)}`);
      heading.scope = 'row';
      row.append(heading);
      for (const [slot] of slotColumns) {
        const plan = bySlot.get(`${date}/${slot}`);
        const cell = node('td', null, offset >= 0 && !plan?.confirmed ? 'planner-slot-warning' : '');
        if (plan && !plan.confirmed) {
          cell.append(node('span', plan.label), node('small', 'Unconfirmed', 'planner-slot-status'));
        } else {
          cell.textContent = plan?.label ?? 'Not decided';
        }
        row.append(cell);
      }
      body.append(row);
    }
    table.append(header, body);
    panel.append(table);
    return panel;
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
    function eventTime(event, groupDay) {
      if (event.start_date) {
        const finalDay = lastAllDay(event);
        if (finalDay.getTime() === midnightUtc(event.start_date).getTime()) return 'All day';
        return `All day · ${formatDate(event.start_date)} – ${shortDate.format(finalDay)}`;
      }
      const start = new Date(event.starts_at_utc);
      const end = new Date(event.ends_at_utc);
      const startDay = dayOf(start);
      const endDay = dayOf(end);
      if (startDay === groupDay && endDay === groupDay) {
        return `${formatTime.format(start)} – ${formatTime.format(end)}`;
      }
      return `${formatDate(startDay)}, ${formatTime.format(start)} – ${formatDate(endDay)}, ${formatTime.format(end)}`;
    }
    function appendEventGroups(parent, groups) {
      for (const [day, events] of groups) {
        const list = node('ul', null, 'planner-list');
        for (const event of events) {
          const time = eventTime(event, day);
          const meta = event.location ? `${time} · ${event.location}` : time;
          entry(list, event.title, event.confirmed ? 'Confirmed' : 'Prospective',
            event.confirmed ? 'planner-positive' : '', meta, event.notes);
        }
        parent.append(node('h3', day === today ? `Today · ${formatDate(day)}` : formatDate(day)), list);
      }
    }
    const agenda = node('section', null, 'planner-panel');
    agenda.append(node('h2', 'Agenda'), node('p', `Times shown in ${timeZone}`, 'planner-meta'));
    const { upcoming, past } = groupEvents(snapshot.events, now, timeZone);
    if (!upcoming.length) agenda.append(node('p', 'No upcoming events.', 'planner-empty'));
    appendEventGroups(agenda, upcoming);
    if (past.length) {
      const details = node('details', null, 'planner-completed');
      const count = past.reduce((total, [, events]) => total + events.length, 0);
      details.append(node('summary', `Completed events (${count})`));
      appendEventGroups(details, past);
      agenda.append(details);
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
    output.append(renderDailyPlan(snapshot.dailySlots, now, node), agenda, tasks);
  }

  return { readPlanner, groupEvents, sortTodos, renderPlanner };
})();

// The browser loads this as a deferred script; Node uses the same code in tests.
if (typeof module !== 'undefined') module.exports = PlannerView;
