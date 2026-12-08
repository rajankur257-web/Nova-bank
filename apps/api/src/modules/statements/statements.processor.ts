import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { STATEMENTS_QUEUE, type StatementJobData, StatementsService } from './statements.service';

@Processor(STATEMENTS_QUEUE, {
  autorun: process.env.DISABLE_BULLMQ_WORKERS !== 'true',
  concurrency: 1,
  drainDelay: 30,
  stalledInterval: 120_000,
  lockDuration: 60_000,
  maxStalledCount: 1,
})
export class StatementsProcessor extends WorkerHost {
  constructor(private readonly statementsService: StatementsService) {
    super();
  }

  async process(job: Job<StatementJobData>): Promise<void> {
    await this.statementsService.generateStatementPdf(job.data.accountId, job.data.month);
  }
}
