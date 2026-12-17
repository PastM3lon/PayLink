ALTER TABLE `audit_record`
    ADD COLUMN `owner_account_id` CHAR(36) NULL;

UPDATE `audit_record` AS audit
JOIN `account` AS owner ON audit.`subject_id` = owner.`id`
SET audit.`owner_account_id` = owner.`id`
WHERE audit.`subject_type` = 'account';

UPDATE `audit_record` AS audit
JOIN `wallet` ON audit.`subject_id` = `wallet`.`id`
SET audit.`owner_account_id` = `wallet`.`account_id`
WHERE audit.`subject_type` = 'wallet';

UPDATE `audit_record` AS audit
JOIN `payment` ON audit.`subject_id` = `payment`.`id`
SET audit.`owner_account_id` = `payment`.`payer_id`
WHERE audit.`subject_type` = 'payment';

UPDATE `audit_record` AS audit
JOIN `top_up` ON audit.`subject_id` = `top_up`.`id`
JOIN `wallet` ON `top_up`.`wallet_id` = `wallet`.`id`
SET audit.`owner_account_id` = `wallet`.`account_id`
WHERE audit.`subject_type` = 'top_up';

CREATE INDEX `audit_record_owner_account_id_idx`
    ON `audit_record`(`owner_account_id`);

ALTER TABLE `audit_record`
    ADD CONSTRAINT `audit_record_owner_account_id_fkey`
    FOREIGN KEY (`owner_account_id`) REFERENCES `account`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;
