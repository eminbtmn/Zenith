type QueuedTask<T> = () => Promise<T>;

let queueTail: Promise<void> = Promise.resolve();

/**
 * Serializes Windows UIAutomation & clipboard mutations onto a single FIFO queue
 * so concurrent mobile requests cannot steal focus or interleave keystrokes.
 */
export function serializeUiaTask<T>(
  label: string,
  fn: QueuedTask<T>,
  timeoutMs = 30_000,
): Promise<T> {
  const run = queueTail.then(async () => {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`UIA task "${label}" timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  });

  queueTail = run.then(
    () => undefined,
    () => undefined,
  );

  return run;
}
