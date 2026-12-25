/**
 * Makes this server process hear its own notifications. That is what drains
 * the push outbox and the mail outboxes right after a commit.
 *
 * Inside a test runner the code under test runs in the test process: there
 * is no stream to serve, and a listening connection would keep the worker
 * alive. The drains are called by the tests themselves.
 */
import { scheduleMailDrain, scheduleTextDrain } from "./mail/schedule";
import { scheduleDrain } from "./push/drain";
import { ensureListening, onMailQueued, onPushQueued } from "./realtime";

export function listenForQueues(): void {
  if (process.env.VITEST) return;
  onPushQueued(scheduleDrain);
  onMailQueued(() => {
    scheduleMailDrain();
    scheduleTextDrain();
  });
  void ensureListening();
}
