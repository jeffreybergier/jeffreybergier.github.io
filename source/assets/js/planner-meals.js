// Week calculations shared by the browser and the secure CLI. Dates are JST
// calendar keys; UTC arithmetic here advances civil days, not event times.
const PlannerMeals = (() => {
  const fields = { pickles: '漬物', soup: '味噌汁／スープ', side: 'サイド', main: 'メイン', buy: 'Buy', notes: 'Notes', status: 'Meal status' };
  const statuses = { planned: 'Planned', eaten: 'Eaten', skipped: 'Skipped' };
  const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  function monday(date) {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    return shift(date, -((weekday + 6) % 7));
  }
  function shopping(details) {
    return [...new Set(details.flatMap(meal => meal?.buy || []))];
  }
  return { fields, statuses, monday, shift, shopping };
})();
if (typeof module !== 'undefined') module.exports = PlannerMeals;
