CREATE INDEX `ledger_entry_wallet_id_type_amount_idx`
    ON `ledger_entry`(`wallet_id`, `type`, `amount`);

DROP INDEX `ledger_entry_wallet_id_idx` ON `ledger_entry`;

CREATE INDEX `audit_record_occurred_at_id_idx`
    ON `audit_record`(`occurred_at`, `id`);

CREATE INDEX `audit_record_owner_account_id_occurred_at_id_idx`
    ON `audit_record`(`owner_account_id`, `occurred_at`, `id`);

DROP INDEX `audit_record_owner_account_id_idx` ON `audit_record`;
