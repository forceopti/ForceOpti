import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_BACKUP_COOLDOWN_MS,
  DEFAULT_BACKUP_PREFS,
  classifyRestorePointLogLevel,
  shouldRecordBackupTimestamp,
  shouldRunAutoBackup,
} from "../src/lib/backupPolicy.ts";

test("DEFAULT_BACKUP_PREFS enables both auto-backup toggles", () => {
  assert.equal(DEFAULT_BACKUP_PREFS.auto_backup_before_first_tweak, true);
  assert.equal(DEFAULT_BACKUP_PREFS.auto_backup_before_first_cleanup, true);
  assert.equal(DEFAULT_BACKUP_PREFS.last_auto_backup_at, null);
});

test("shouldRunAutoBackup respects toggle flags and session guard", () => {
  const now = Date.parse("2026-12-29T12:00:00Z");

  assert.equal(
    shouldRunAutoBackup("tweak", DEFAULT_BACKUP_PREFS, false, now),
    true
  );
  assert.equal(
    shouldRunAutoBackup("cleanup", DEFAULT_BACKUP_PREFS, false, now),
    true
  );

  // Disabled per-trigger flags
  assert.equal(
    shouldRunAutoBackup(
      "tweak",
      { ...DEFAULT_BACKUP_PREFS, auto_backup_before_first_tweak: false },
      false,
      now
    ),
    false
  );
  assert.equal(
    shouldRunAutoBackup(
      "cleanup",
      { ...DEFAULT_BACKUP_PREFS, auto_backup_before_first_cleanup: false },
      false,
      now
    ),
    false
  );

  // Already attempted in current session
  assert.equal(
    shouldRunAutoBackup("tweak", DEFAULT_BACKUP_PREFS, true, now),
    false
  );
  assert.equal(
    shouldRunAutoBackup("cleanup", DEFAULT_BACKUP_PREFS, true, now),
    false
  );
});

test("shouldRunAutoBackup enforces 24-hour cooldown window", () => {
  const baseMs = Date.parse("2026-12-29T12:00:00Z");
  const prefsRecent = {
    ...DEFAULT_BACKUP_PREFS,
    last_auto_backup_at: new Date(baseMs - 2 * 60 * 60 * 1000).toISOString(),
  };
  assert.equal(shouldRunAutoBackup("tweak", prefsRecent, false, baseMs), false);

  const prefsExpired = {
    ...DEFAULT_BACKUP_PREFS,
    last_auto_backup_at: new Date(
      baseMs - AUTO_BACKUP_COOLDOWN_MS - 1000
    ).toISOString(),
  };
  assert.equal(shouldRunAutoBackup("tweak", prefsExpired, false, baseMs), true);

  const prefsInvalid = {
    ...DEFAULT_BACKUP_PREFS,
    last_auto_backup_at: "invalid-timestamp",
  };
  assert.equal(shouldRunAutoBackup("cleanup", prefsInvalid, false, baseMs), true);
});

test("classifyRestorePointLogLevel maps created to ok and warnings to warn", () => {
  assert.equal(
    classifyRestorePointLogLevel({
      success: true,
      warning: false,
      outcome: "created",
      message_ru: "Создана",
      stdout: "Создана",
      stderr: "",
      executed_cmd: "Checkpoint-Computer",
      created_at: "2026-12-29T12:00:00Z",
    }),
    "ok"
  );

  for (const outcome of [
    "warn_no_admin",
    "warn_rate_limited",
    "warn_disabled",
    "warn_failed",
  ]) {
    assert.equal(
      classifyRestorePointLogLevel({
        success: false,
        warning: true,
        outcome,
        message_ru: "Предупреждение",
        stdout: "",
        stderr: "Предупреждение",
        executed_cmd: "Checkpoint-Computer",
        created_at: null,
      }),
      "warn"
    );
  }
});

test("shouldRecordBackupTimestamp records created and rate-limited outcomes only", () => {
  const base = {
    success: false,
    warning: true,
    message_ru: "",
    stdout: "",
    stderr: "",
    executed_cmd: "",
    created_at: null,
  };
  assert.equal(
    shouldRecordBackupTimestamp({ ...base, success: true, warning: false, outcome: "created" }),
    true
  );
  assert.equal(
    shouldRecordBackupTimestamp({ ...base, outcome: "warn_rate_limited" }),
    true
  );
  assert.equal(
    shouldRecordBackupTimestamp({ ...base, outcome: "warn_disabled" }),
    false
  );
  assert.equal(
    shouldRecordBackupTimestamp({ ...base, outcome: "warn_no_admin" }),
    false
  );
});
