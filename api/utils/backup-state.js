// api/utils/backup-state.js — starea copiei de rezervă, pentru „Test complet” din AlohaAdmin.
const ok = message => ({ status: 'ok', message }), bad = message => ({ status: 'error', message });
// Scris de scripts/backup-db.sh: generated_at = ultima copie întreagă ajunsă și pe GitHub, local_at = ultima întreagă pe server.
export const BACKUP_STATE = '/var/log/alohascan-backup.json';
export function backupState(s, now = Date.now()) {
  const hours = t => { const h = (now - Date.parse(t)) / 3_600_000; return Number.isFinite(h) ? h : Infinity; };
  const ago = h => h === Infinity ? 'niciodată' : h < 1 ? 'acum mai puțin de o oră' : h < 48 ? `acum ${Math.round(h)} ore` : `acum ${Math.round(h / 24)} zile`;
  const far = hours(s?.generated_at), near = hours(s?.local_at);
  if (far <= 27 && !s.error) return ok(`întreagă, pe server și pe GitHub, ${ago(far)} · ${Math.round(s.bytes / 1e6)} MB, ${s.tables} tabele`);
  return bad(`${s?.error ? s.error + ' · ' : ''}pe GitHub: ${ago(far)} · pe server: ${ago(near)}`);
}
