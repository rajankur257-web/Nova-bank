import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { RECONCILIATION_QUEUE, ReconciliationService } from './reconciliation.service';

@Processor(RECONCILIATION_QUEUE, {
  autorun: process.env.DISABLE_BULLMQ_WORKERS !== 'true',
  drainDelay: 60,
  stalledInterval: 300_000,
})
export class ReconciliationProcessor extends WorkerHost {
  constructor(private readonly reconciliationService: ReconciliationService) {
    super();
  }

  async process(_job: Job): Promise<unknown> {
    return this.reconciliationService.runReconciliation();
  }
}
