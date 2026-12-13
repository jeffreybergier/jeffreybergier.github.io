'use strict';
// Dates are JST civil keys; UTC arithmetic advances calendar days, not times.
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
function monday(date) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return shift(date, -((weekday + 6) % 7));
}
module.exports = { monday, shift };
