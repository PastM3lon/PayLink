import { Worker, type ConnectionOptions } from 'bullmq';
import type { NotificationJobData } from './notification-job';
import type { NotificationJobProcessor } from './notification-job.processor';

export interface NotificationWorkerOptions {
  connection: ConnectionOptions;
  queueName: string;
  processor: NotificationJobProcessor;
  concurrency?: number;
}

/** Starts consuming the notification queue. Call close() to stop it. */
export function startNotificationWorker(
  options: NotificationWorkerOptions,
): Worker<NotificationJobData> {
  const worker = new Worker<NotificationJobData>(
    options.queueName,
    (job) => options.processor.process(job),
    {
      connection: options.connection,
      concurrency: options.concurrency ?? 5,
      settings: {
        // The wait before retry N is the N-th delay stored in the job.
        backoffStrategy: (attemptsMade, _type, _error, job) => {
          const data = job?.data as NotificationJobData | undefined;
          return data?.retryDelaysMs[attemptsMade - 1] ?? 0;
        },
      },
    },
  );
  // Without a listener an "error" event would crash the process.
  worker.on('error', (error) => {
    console.error(`Notification worker error: ${error.message}`);
  });
  return worker;
}
