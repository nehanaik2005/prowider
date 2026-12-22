-- Add PostgreSQL CHECK constraints for rock-solid quota and calendar period invariants.
ALTER TABLE "ProviderMonthlyQuota"
  ADD CONSTRAINT "chk_quota_month_range" CHECK ("month" >= 1 AND "month" <= 12),
  ADD CONSTRAINT "chk_quota_limit_positive" CHECK ("quotaLimit" > 0),
  ADD CONSTRAINT "chk_quota_received_bounds" CHECK ("receivedCount" >= 0 AND "receivedCount" <= "quotaLimit");

ALTER TABLE "Lead"
  ADD CONSTRAINT "chk_lead_month_range" CHECK ("month" >= 1 AND "month" <= 12);

ALTER TABLE "Subscription"
  ADD CONSTRAINT "chk_subscription_month_range" CHECK ("targetMonth" >= 1 AND "targetMonth" <= 12),
  ADD CONSTRAINT "chk_subscription_amount_positive" CHECK ("amountCents" > 0);
