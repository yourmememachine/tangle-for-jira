/**
 * Nightly scheduled rescan: every registered project (board opened,
 * settings saved, or previously scanned) gets a fresh snapshot, with
 * the scheduled function's larger page budget. One project's failure
 * is logged and never stops the others.
 */
import { scanProject, SCHEDULED_MAX_SCAN_PAGES, type ScanDeps } from './scan';

export async function handleScheduledRescan(deps: ScanDeps): Promise<void> {
  const projects = await deps.store.listProjects();
  for (const projectKey of projects) {
    try {
      await scanProject(deps, projectKey, { maxPages: SCHEDULED_MAX_SCAN_PAGES });
    } catch (error) {
      console.error(`Tangle: nightly rescan failed for ${projectKey}: ${String(error)}`);
    }
  }
}
