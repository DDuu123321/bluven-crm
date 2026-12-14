-- Once an order is with operations, the salesperson no longer reads operations' side of it:
-- what operations noted and arranged, the files they added and their correspondence with the
-- customer. Managers and operations read everything. Each of the three records says which side
-- it belongs to.

ALTER TABLE "Activity" ADD COLUMN "opsSide" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Document" ADD COLUMN "opsSide" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "EmailMessage" ADD COLUMN "opsSide" BOOLEAN NOT NULL DEFAULT false;

-- What is on record already. Files: added by somebody in operations who is neither a manager
-- nor the order's salesperson, after the order was pushed.
UPDATE "Document" d
SET "opsSide" = true
FROM "User" u, "Order" o
WHERE d."uploadedById" = u."id"
  AND o."id" = d."orderId"
  AND 'OPS' = ANY (u."roles")
  AND NOT ('MANAGER' = ANY (u."roles") OR 'ADMIN' = ANY (u."roles"))
  AND o."ownerId" IS DISTINCT FROM u."id"
  AND o."firstPushedAt" IS NOT NULL
  AND d."createdAt" >= o."firstPushedAt";

-- E-mail: written from the order by such a person, or read from such a person's mailbox.
UPDATE "EmailMessage" m
SET "opsSide" = true
FROM "User" u, "Order" o
WHERE o."id" = m."orderId"
  AND u."id" = coalesce(m."sentById", (SELECT a."userId" FROM "EmailAccount" a WHERE a."id" = m."accountId"))
  AND 'OPS' = ANY (u."roles")
  AND NOT ('MANAGER' = ANY (u."roles") OR 'ADMIN' = ANY (u."roles"))
  AND o."ownerId" IS DISTINCT FROM u."id";

-- The e-mails the CRM sends the customer for operations: welcome, dates, thank you.
UPDATE "EmailMessage" m
SET "opsSide" = true
FROM "Activity" a
WHERE a."id" = m."activityId" AND a."payload" ? 'noticeId';

-- The timeline: operations' notes, what they arranged, the rebate, and the entries of the files
-- and e-mails above. The certificate of compliance is for the salesperson to pass on, so its
-- entry stays where it is.
UPDATE "Activity" a
SET "opsSide" = true
WHERE a."payload" ->> 'opsNote' = 'true'
   OR (a."type" = 'HANDOFF' AND a."summary" IN ('Operations updated the job', 'Rebate applied for', 'Rebate details updated', 'Rebate marked as not applied for yet', 'Rebate received', 'Rebate marked as not received yet'))
   OR EXISTS (SELECT 1 FROM "EmailMessage" m WHERE m."activityId" = a."id" AND m."opsSide")
   OR (a."type" = 'DOCUMENT' AND EXISTS (
        SELECT 1 FROM "Document" d JOIN "DocumentType" t ON t."id" = d."typeId"
        WHERE d."id" = a."payload" ->> 'documentId' AND d."opsSide" AND t."key" <> 'compliance_certificate'));
