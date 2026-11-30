-- CreateTable
CREATE TABLE "transaction_category_overrides" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "journal_id" UUID NOT NULL,
    "category" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transaction_category_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "transaction_category_overrides_user_id_idx" ON "transaction_category_overrides"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_category_overrides_user_id_journal_id_key" ON "transaction_category_overrides"("user_id", "journal_id");

-- AddForeignKey
ALTER TABLE "transaction_category_overrides" ADD CONSTRAINT "transaction_category_overrides_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_category_overrides" ADD CONSTRAINT "transaction_category_overrides_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "ledger_journals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
