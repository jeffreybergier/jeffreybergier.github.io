// Compatibility with V4/V5 dinner payloads. New entries only store notes text.
const PlannerNotes = (() => {
  const labels = { pickles: '漬物', soup: '味噌汁／スープ', side: 'サイド', main: 'メイン', buy: 'Buy', status: 'Meal status' };
  function mergeLegacyNotes(notes, meal) {
    if (!meal) return notes ?? null;
    const keys = [...new Set([...Object.keys(labels), ...Object.keys(meal)])];
    const lines = keys.filter(key => Object.hasOwn(meal, key) && key !== 'notes' && meal[key] != null).map(key => {
      const value = meal[key];
      const text = typeof value === 'string' ? value : Array.isArray(value) ? value.join(' · ') : JSON.stringify(value);
      return `${Object.hasOwn(labels, key) ? labels[key] : key}: ${text}`;
    });
    const parts = new Map();
    for (const part of [notes, meal.notes, lines.join('\n')]) {
      if (typeof part !== 'string' || !part.trim() || parts.has(part.trim())) continue;
      parts.set(part.trim(), part);
    }
    return [...parts.values()].join('\n\n') || null;
  }
  return { mergeLegacyNotes };
})();
if (typeof module !== 'undefined') module.exports = PlannerNotes;
