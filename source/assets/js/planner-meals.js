// Week calculations shared by the browser and the secure CLI. Dates are JST
// calendar keys; UTC arithmetic here advances civil days, not event times.
const PlannerMeals = (() => {
  const fields = { pickles: '漬物', soup: '味噌汁／スープ', side: 'サイド', main: 'メイン', buy: 'Buy', notes: 'Notes', status: 'Meal status' };
  const statuses = { planned: 'Planned', eaten: 'Eaten', skipped: 'Skipped' };
  const labels = { coopDecision: 'Decide Coop mains', coopDeadline: 'Coop order deadline', greenbeans: 'Greenbeans order', picklePrep: 'Make pickle batch', delivery: 'Coop delivery', useBy: 'Coop kit use-by' };
  const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  function monday(date) {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    return shift(date, -((weekday + 6) % 7));
  }
  function gates(date, overrides = {}) {
    const delivery = Object.hasOwn(overrides, 'delivery') ? overrides.delivery : { date: shift(date, 1) };
    return {
      coopDecision: { date: shift(date, -7) }, coopDeadline: { date: shift(date, -5) },
      greenbeans: null, picklePrep: { date: shift(date, -2) }, delivery,
      useBy: delivery ? { date: shift(delivery.date, 1) } : null, ...overrides,
    };
  }
  function shopping(details) {
    return [...new Set(details.flatMap(meal => meal?.buy || []))];
  }
  return { fields, statuses, labels, gates, monday, shift, shopping };
})();
if (typeof module !== 'undefined') module.exports = PlannerMeals;
