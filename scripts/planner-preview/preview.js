(async function () {
  const status = document.getElementById('planner-status');
  try {
    const response = await fetch('./fixture.sqlite');
    if (!response.ok) throw new Error(`Fixture request failed (${response.status}).`);
    const SQL = await initSqlJs({ locateFile: file => new URL(`./assets/js/${file}`, document.baseURI).href });
    const db = new SQL.Database(new Uint8Array(await response.arrayBuffer()));
    try {
      PlannerView.renderPlanner(document.getElementById('planner-output'), PlannerView.readPlanner(db));
    } finally { db.close(); }
    status.hidden = true;
  } catch (error) { status.textContent = `Preview failed: ${error.message}`; }
})();
