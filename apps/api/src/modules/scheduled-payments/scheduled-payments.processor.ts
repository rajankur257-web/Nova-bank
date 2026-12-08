import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import {
  SCHEDULED_PAYMENTS_QUEUE,
  type ScheduledPaymentJobData,
  ScheduledPaymentsService,
} from './scheduled-payments.service';

@Processor(SCHEDULED_PAYMENTS_QUEUE, {
  autorun: process.env.DISABLE_BULLMQ_WORKERS !== 'true',
  concurrency: 1,
  drainDelay: 30,
  stalledInterval: 120_000,
  lockDuration: 60_000,
  maxStalledCount: 1,
})
export class ScheduledPaymentsProcessor extends WorkerHost {
  constructor(private readonly scheduledPaymentsService: ScheduledPaymentsService) {
    super();
  }

  async process(job: Job<ScheduledPaymentJobData>): Promise<void> {
    await this.scheduledPaymentsService.executeScheduleJob(
      job.data.scheduleId,
      job.data.runDateKey,
    );
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ScheduledPaymentJobData> | undefined, error: Error): Promise<void> {
    if (!job) return;
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade >= maxAttempts) {
      await this.scheduledPaymentsService.notifyFinalFailure(
        job.data.scheduleId,
        job.data.runDateKey,
        error.message,
      );
    }
  }
}
