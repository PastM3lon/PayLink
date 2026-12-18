-- US-26 AC-5: a paid line in the settlement file whose reference PayLink does not know.
ALTER TABLE `reconciliation_difference`
  MODIFY `type` ENUM('FAILED_BUT_PAID_IN_FILE', 'REFUNDED_BUT_PAID_IN_FILE', 'MISSING_IN_FILE', 'UNKNOWN_IN_PAYLINK', 'AMOUNT_MISMATCH', 'UNKNOWN_REFERENCE_IN_FILE') NOT NULL;
