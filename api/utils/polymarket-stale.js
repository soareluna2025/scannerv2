// Legaturi Polymarket ramase pe un eveniment inchis (meci reprogramat cu peste 48 h: Polymarket inchide evenimentul vechi,
// iar API-Football pastreaza acelasi fixture_id). Se sterg DOAR cu dovada: evenimentul exact, citit direct, are closed=true.
// Eroare, 404 sau raspuns neclar -> legatura ramane.
export async function dropClosedLinks({ links, openSlugs, getEvent, remove, log = () => {} }) {
  let checked = 0, removed = 0, failed = 0;
  for (const l of links) {
    if (openSlugs.has(l.slug)) continue;   // vazut deschis chiar acum
    checked++;
    try {
      const e = await getEvent(l.slug);
      if (e?.slug !== l.slug || e.closed !== true) continue;
      await remove(l);
      removed++;
      log('LEGATURA-STEARSA', l.fixture_id, l.home_team_name, 'vs', l.away_team_name, '| eveniment inchis:', l.slug);
    } catch (err) {
      failed++;
      if (failed >= 5 && !removed) break;   // Polymarket nu raspunde: urmatoarea rulare reia
    }
  }
  return { checked, removed, failed };
}
