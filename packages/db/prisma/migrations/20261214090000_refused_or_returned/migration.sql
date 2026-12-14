-- Operations either accepts or refuses what sales pushed. An order they had accepted can still
-- come back to sales later, which is a different thing: the submission remembers whether it was
-- ever accepted, so the two can be told apart afterwards.

ALTER TABLE "HandoffPackage" ADD COLUMN "acceptedAt" TIMESTAMP(3);

UPDATE "HandoffPackage" SET "acceptedAt" = "decidedAt" WHERE "decision" = 'ACCEPTED';

-- A submission that was accepted and came back later: the timeline has the day it was accepted.
UPDATE "HandoffPackage" p
SET "acceptedAt" = a."at"
FROM (
    SELECT "payload"->>'handoffId' AS "handoffId", min("occurredAt") AS "at"
    FROM "Activity"
    WHERE "type" = 'HANDOFF' AND "summary" = 'Accepted by operations'
    GROUP BY 1
) a
WHERE p."decision" = 'RETURNED' AND p."acceptedAt" IS NULL AND a."handoffId" = p."id";
