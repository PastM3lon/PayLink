-- CreateTable
CREATE TABLE `account` (
    `id` CHAR(36) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `role` ENUM('CUSTOMER', 'AGENT', 'SUPPORT', 'ADMIN') NOT NULL,
    `verification_level` ENUM('BASIC', 'VERIFIED') NOT NULL,
    `blocked` BOOLEAN NOT NULL DEFAULT false,
    `blocked_until` DATETIME(3) NULL,
    `block_reason` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `account_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wallet` (
    `id` CHAR(36) NOT NULL,
    `account_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `wallet_account_id_key`(`account_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ledger_entry` (
    `id` CHAR(36) NOT NULL,
    `wallet_id` CHAR(36) NOT NULL,
    `payment_id` CHAR(36) NULL,
    `top_up_id` CHAR(36) NULL,
    `agent_id` CHAR(36) NULL,
    `type` ENUM('TOP_UP', 'HOLD', 'RELEASE', 'FINAL_CHARGE', 'FEE_INCOME', 'COMMISSION') NOT NULL,
    `amount` DECIMAL(19, 2) NOT NULL,
    `reason` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ledger_entry_top_up_id_key`(`top_up_id`),
    INDEX `ledger_entry_wallet_id_idx`(`wallet_id`),
    INDEX `ledger_entry_payment_id_idx`(`payment_id`),
    INDEX `ledger_entry_agent_id_idx`(`agent_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hold` (
    `id` CHAR(36) NOT NULL,
    `wallet_id` CHAR(36) NOT NULL,
    `payment_id` CHAR(36) NOT NULL,
    `amount` DECIMAL(19, 2) NOT NULL,
    `status` ENUM('ACTIVE', 'CHARGED', 'RELEASED') NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `closed_at` DATETIME(3) NULL,

    UNIQUE INDEX `hold_payment_id_key`(`payment_id`),
    INDEX `hold_wallet_id_idx`(`wallet_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `top_up` (
    `id` CHAR(36) NOT NULL,
    `wallet_id` CHAR(36) NOT NULL,
    `agent_id` CHAR(36) NULL,
    `amount` DECIMAL(19, 2) NOT NULL,
    `method` ENUM('SIMULATED_CARD', 'AGENT_CASH') NOT NULL,
    `idempotency_key` VARCHAR(191) NOT NULL,
    `request_fingerprint` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `top_up_agent_id_idx`(`agent_id`),
    UNIQUE INDEX `top_up_wallet_id_idempotency_key_key`(`wallet_id`, `idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biller` (
    `id` CHAR(36) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `protocol` ENUM('REST_JSON', 'SOAP_XML', 'REST_JSON_ASYNC', 'BATCH_CSV') NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `supports_live_inquiry` BOOLEAN NOT NULL,
    `supports_status_query` BOOLEAN NOT NULL,
    `is_asynchronous` BOOLEAN NOT NULL,

    UNIQUE INDEX `biller_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biller_service` (
    `id` CHAR(36) NOT NULL,
    `biller_id` CHAR(36) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `required_fields` JSON NOT NULL,
    `min_amount` DECIMAL(19, 2) NOT NULL,
    `max_amount` DECIMAL(19, 2) NOT NULL,
    `fee_type` ENUM('FIXED', 'PERCENTAGE', 'TIERED') NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,

    INDEX `biller_service_biller_id_idx`(`biller_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `promotion` (
    `id` CHAR(36) NOT NULL,
    `biller_id` CHAR(36) NOT NULL,
    `start_date` DATE NOT NULL,
    `end_date` DATE NOT NULL,

    INDEX `promotion_biller_id_idx`(`biller_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inquiry` (
    `id` CHAR(36) NOT NULL,
    `customer_id` CHAR(36) NOT NULL,
    `biller_service_id` CHAR(36) NOT NULL,
    `bill_input` JSON NOT NULL,
    `amount_due` DECIMAL(19, 2) NOT NULL,
    `fee` DECIMAL(19, 2) NOT NULL,
    `total` DECIMAL(19, 2) NOT NULL,
    `used` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `inquiry_customer_id_idx`(`customer_id`),
    INDEX `inquiry_biller_service_id_idx`(`biller_service_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment` (
    `id` CHAR(36) NOT NULL,
    `reference` VARCHAR(191) NOT NULL,
    `customer_id` CHAR(36) NOT NULL,
    `payer_id` CHAR(36) NOT NULL,
    `agent_id` CHAR(36) NULL,
    `biller_service_id` CHAR(36) NOT NULL,
    `inquiry_id` CHAR(36) NULL,
    `bill_input` JSON NOT NULL,
    `amount` DECIMAL(19, 2) NOT NULL,
    `fee` DECIMAL(19, 2) NOT NULL,
    `total` DECIMAL(19, 2) NOT NULL,
    `state` ENUM('INITIATED', 'FUNDS_HELD', 'SENT_TO_BILLER', 'COMPLETED', 'REJECTED', 'FAILED', 'UNKNOWN', 'REFUNDED') NOT NULL,
    `rejection_reason` VARCHAR(191) NULL,
    `failure_reason` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `payment_reference_key`(`reference`),
    UNIQUE INDEX `payment_inquiry_id_key`(`inquiry_id`),
    INDEX `payment_customer_id_idx`(`customer_id`),
    INDEX `payment_payer_id_created_at_idx`(`payer_id`, `created_at`),
    INDEX `payment_payer_id_state_created_at_idx`(`payer_id`, `state`, `created_at`),
    INDEX `payment_agent_id_idx`(`agent_id`),
    INDEX `payment_biller_service_id_idx`(`biller_service_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_transition` (
    `id` CHAR(36) NOT NULL,
    `payment_id` CHAR(36) NOT NULL,
    `from_state` VARCHAR(50) NULL,
    `to_state` VARCHAR(50) NOT NULL,
    `event` VARCHAR(191) NOT NULL,
    `reason` VARCHAR(191) NULL,
    `occurred_at` DATETIME(3) NOT NULL,

    INDEX `payment_transition_payment_id_idx`(`payment_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `idempotency_record` (
    `id` CHAR(36) NOT NULL,
    `customer_id` CHAR(36) NOT NULL,
    `idempotency_key` VARCHAR(191) NOT NULL,
    `request_fingerprint` VARCHAR(191) NOT NULL,
    `payment_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `idempotency_record_payment_id_key`(`payment_id`),
    INDEX `idempotency_record_customer_id_idx`(`customer_id`),
    UNIQUE INDEX `idempotency_record_customer_id_idempotency_key_key`(`customer_id`, `idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biller_callback` (
    `id` CHAR(36) NOT NULL,
    `payment_id` CHAR(36) NULL,
    `payment_reference` VARCHAR(191) NOT NULL,
    `result` VARCHAR(191) NOT NULL,
    `outcome` ENUM('APPLIED', 'IGNORED') NOT NULL,
    `ignore_reason` VARCHAR(191) NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `biller_callback_payment_id_idx`(`payment_id`),
    INDEX `biller_callback_payment_reference_idx`(`payment_reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biller_event` (
    `id` CHAR(36) NOT NULL,
    `payment_id` CHAR(36) NULL,
    `payment_reference` VARCHAR(191) NOT NULL,
    `event_type` VARCHAR(191) NOT NULL,
    `outcome` ENUM('IGNORED') NOT NULL,
    `ignore_reason` VARCHAR(191) NOT NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `biller_event_payment_id_idx`(`payment_id`),
    INDEX `biller_event_payment_reference_idx`(`payment_reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biller_response_log` (
    `id` CHAR(36) NOT NULL,
    `payment_id` CHAR(36) NOT NULL,
    `call_type` ENUM('PAYMENT', 'STATUS_QUERY') NOT NULL,
    `attempt_number` INTEGER NOT NULL,
    `request` TEXT NOT NULL,
    `response` TEXT NOT NULL,
    `received_at` DATETIME(3) NOT NULL,

    INDEX `biller_response_log_payment_id_idx`(`payment_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notification` (
    `id` CHAR(36) NOT NULL,
    `payment_id` CHAR(36) NOT NULL,
    `recipient_id` CHAR(36) NOT NULL,
    `channel` ENUM('SMS', 'PUSH', 'EMAIL') NOT NULL,
    `template_id` VARCHAR(191) NOT NULL,
    `body` TEXT NOT NULL,
    `status` ENUM('PENDING', 'DELIVERED', 'UNDELIVERED') NOT NULL DEFAULT 'PENDING',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notification_payment_id_idx`(`payment_id`),
    INDEX `notification_recipient_id_idx`(`recipient_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notification_attempt` (
    `id` CHAR(36) NOT NULL,
    `notification_id` CHAR(36) NOT NULL,
    `attempt_number` INTEGER NOT NULL,
    `attempted_at` DATETIME(3) NOT NULL,
    `success` BOOLEAN NOT NULL,
    `error` VARCHAR(191) NULL,

    INDEX `notification_attempt_notification_id_idx`(`notification_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `settlement_file` (
    `id` CHAR(36) NOT NULL,
    `biller_id` CHAR(36) NOT NULL,
    `file_date` DATE NOT NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `settlement_file_biller_id_idx`(`biller_id`),
    UNIQUE INDEX `settlement_file_biller_id_file_date_key`(`biller_id`, `file_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `settlement_line` (
    `id` CHAR(36) NOT NULL,
    `settlement_file_id` CHAR(36) NOT NULL,
    `payment_reference` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(19, 2) NOT NULL,
    `status` VARCHAR(50) NOT NULL,

    INDEX `settlement_line_settlement_file_id_idx`(`settlement_file_id`),
    INDEX `settlement_line_payment_reference_idx`(`payment_reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `reconciliation_difference` (
    `id` CHAR(36) NOT NULL,
    `report_date` DATE NOT NULL,
    `settlement_file_id` CHAR(36) NULL,
    `payment_id` CHAR(36) NULL,
    `payment_reference` VARCHAR(191) NOT NULL,
    `type` ENUM('FAILED_BUT_PAID_IN_FILE', 'REFUNDED_BUT_PAID_IN_FILE', 'MISSING_IN_FILE', 'UNKNOWN_IN_PAYLINK', 'AMOUNT_MISMATCH') NOT NULL,
    `paylink_amount` DECIMAL(19, 2) NULL,
    `file_amount` DECIMAL(19, 2) NULL,
    `paylink_state` VARCHAR(50) NULL,
    `review_status` VARCHAR(50) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `reconciliation_difference_settlement_file_id_idx`(`settlement_file_id`),
    INDEX `reconciliation_difference_payment_id_idx`(`payment_id`),
    INDEX `reconciliation_difference_payment_reference_idx`(`payment_reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audit_record` (
    `id` CHAR(36) NOT NULL,
    `actor_type` ENUM('ACCOUNT', 'SYSTEM') NOT NULL,
    `actor_id` CHAR(36) NULL,
    `action` VARCHAR(191) NOT NULL,
    `reason` VARCHAR(191) NOT NULL,
    `subject_type` VARCHAR(191) NOT NULL,
    `subject_id` CHAR(36) NOT NULL,
    `amount` DECIMAL(19, 2) NULL,
    `old_value` VARCHAR(191) NULL,
    `new_value` VARCHAR(191) NULL,
    `occurred_at` DATETIME(3) NOT NULL,

    INDEX `audit_record_subject_type_subject_id_idx`(`subject_type`, `subject_id`),
    INDEX `audit_record_actor_id_idx`(`actor_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `configuration_setting` (
    `id` CHAR(36) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `value` VARCHAR(191) NOT NULL,
    `updated_by` CHAR(36) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `configuration_setting_key_key`(`key`),
    INDEX `configuration_setting_updated_by_idx`(`updated_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `wallet` ADD CONSTRAINT `wallet_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ledger_entry` ADD CONSTRAINT `ledger_entry_wallet_id_fkey` FOREIGN KEY (`wallet_id`) REFERENCES `wallet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ledger_entry` ADD CONSTRAINT `ledger_entry_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ledger_entry` ADD CONSTRAINT `ledger_entry_top_up_id_fkey` FOREIGN KEY (`top_up_id`) REFERENCES `top_up`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ledger_entry` ADD CONSTRAINT `ledger_entry_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `account`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hold` ADD CONSTRAINT `hold_wallet_id_fkey` FOREIGN KEY (`wallet_id`) REFERENCES `wallet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hold` ADD CONSTRAINT `hold_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `top_up` ADD CONSTRAINT `top_up_wallet_id_fkey` FOREIGN KEY (`wallet_id`) REFERENCES `wallet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `top_up` ADD CONSTRAINT `top_up_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `account`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `biller_service` ADD CONSTRAINT `biller_service_biller_id_fkey` FOREIGN KEY (`biller_id`) REFERENCES `biller`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `promotion` ADD CONSTRAINT `promotion_biller_id_fkey` FOREIGN KEY (`biller_id`) REFERENCES `biller`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inquiry` ADD CONSTRAINT `inquiry_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inquiry` ADD CONSTRAINT `inquiry_biller_service_id_fkey` FOREIGN KEY (`biller_service_id`) REFERENCES `biller_service`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment` ADD CONSTRAINT `payment_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment` ADD CONSTRAINT `payment_payer_id_fkey` FOREIGN KEY (`payer_id`) REFERENCES `account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment` ADD CONSTRAINT `payment_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `account`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment` ADD CONSTRAINT `payment_biller_service_id_fkey` FOREIGN KEY (`biller_service_id`) REFERENCES `biller_service`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment` ADD CONSTRAINT `payment_inquiry_id_fkey` FOREIGN KEY (`inquiry_id`) REFERENCES `inquiry`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_transition` ADD CONSTRAINT `payment_transition_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `idempotency_record` ADD CONSTRAINT `idempotency_record_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `idempotency_record` ADD CONSTRAINT `idempotency_record_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `biller_callback` ADD CONSTRAINT `biller_callback_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `biller_event` ADD CONSTRAINT `biller_event_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `biller_response_log` ADD CONSTRAINT `biller_response_log_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification` ADD CONSTRAINT `notification_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification` ADD CONSTRAINT `notification_recipient_id_fkey` FOREIGN KEY (`recipient_id`) REFERENCES `account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification_attempt` ADD CONSTRAINT `notification_attempt_notification_id_fkey` FOREIGN KEY (`notification_id`) REFERENCES `notification`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `settlement_file` ADD CONSTRAINT `settlement_file_biller_id_fkey` FOREIGN KEY (`biller_id`) REFERENCES `biller`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `settlement_line` ADD CONSTRAINT `settlement_line_settlement_file_id_fkey` FOREIGN KEY (`settlement_file_id`) REFERENCES `settlement_file`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reconciliation_difference` ADD CONSTRAINT `reconciliation_difference_settlement_file_id_fkey` FOREIGN KEY (`settlement_file_id`) REFERENCES `settlement_file`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reconciliation_difference` ADD CONSTRAINT `reconciliation_difference_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `audit_record` ADD CONSTRAINT `audit_record_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `account`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `configuration_setting` ADD CONSTRAINT `configuration_setting_updated_by_fkey` FOREIGN KEY (`updated_by`) REFERENCES `account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
