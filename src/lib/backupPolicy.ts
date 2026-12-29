import type {
  BackupPrefs,
  ConsoleLogLevel,
  RestorePointResult,
} from "../types/contract";

export const AUTO_BACKUP_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_BACKUP_PREFS: BackupPrefs = {
  auto_backup_before_first_tweak: true,
  auto_backup_before_first_cleanup: true,
  last_auto_backup_at: null,
};

export type AutoBackupTrigger = "tweak" | "cleanup";

export function shouldRunAutoBackup(
  trigger: AutoBackupTrigger,
  prefs: BackupPrefs,
  sessionAttempted: boolean,
  nowMs: number = Date.now()
): boolean {
  const enabled =
    trigger === "tweak"
      ? prefs.auto_backup_before_first_tweak
      : prefs.auto_backup_before_first_cleanup;

  if (!enabled || sessionAttempted) {
    return false;
  }

  if (prefs.last_auto_backup_at) {
    const parsedMs = Date.parse(prefs.last_auto_backup_at);
    if (
      Number.isFinite(parsedMs) &&
      nowMs - parsedMs >= 0 &&
      nowMs - parsedMs < AUTO_BACKUP_COOLDOWN_MS
    ) {
      return false;
    }
  }

  return true;
}

export function classifyRestorePointLogLevel(
  result: RestorePointResult
): ConsoleLogLevel {
  return result.success && !result.warning ? "ok" : "warn";
}

export function shouldRecordBackupTimestamp(
  result: RestorePointResult
): boolean {
  return (
    result.outcome === "created" || result.outcome === "warn_rate_limited"
  );
}
