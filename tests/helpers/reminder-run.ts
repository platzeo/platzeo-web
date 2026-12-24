/**
 * One run of the reminder job in a process of its own, for the test that
 * kills it in the middle (tests/api/guest-mail-outage.api.test.ts):
 *
 *   tsx tests/helpers/reminder-run.ts 2026-12-24T18:00:00Z
 */
async function main() {
  const { runReminderJobs } = await import("../../lib/reminders");
  await runReminderJobs(new Date(process.argv[2]));
  process.exit(0);
}
void main();
