import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { RECONCILIATION_QUEUE, ReconciliationService } from './reconciliation.service';

@Processor(RECONCILIATION_QUEUE, {
  autorun: process.env.DISABLE_BULLMQ_WORKERS !== 'true',
  concurrency: 1,
  drainDelay: 30,
  stalledInterval: 120_000,
  lockDuration: 60_000,
  maxStalledCount: 1,
})
export class ReconciliationProcessor extends WorkerHost {
  constructor(private readonly reconciliationService: ReconciliationService) {
    super();
  }

  async process(_job: Job): Promise<unknown> {
    return this.reconciliationService.runReconciliation();
  }
}
