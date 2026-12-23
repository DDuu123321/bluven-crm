-- After-sales: customers who contact us, the requests that come of it, and the people who see to them.
--
-- Nothing that is stored changes. A message and an entry on the timeline could only belong to a
-- customer until now; from here on they can also belong to the request of somebody who has not been
-- matched to one, so their customer may be empty, but only then.

-- The new role, and the new kind of entry on the timeline. Neither is used in this migration:
-- PostgreSQL only allows that after it is committed.
ALTER TYPE "Role" ADD VALUE 'SUPPORT';
ALTER TYPE "ActivityType" ADD VALUE 'REQUEST';

CREATE TYPE "RequestLine" AS ENUM ('SUPPORT', 'OPERATIONS', 'SALES');
CREATE TYPE "RequestChannel" AS ENUM ('EMAIL', 'PHONE', 'WEBSITE', 'OTHER');
CREATE TYPE "RequestState" AS ENUM ('OPEN', 'WAITING', 'CLOSED');

CREATE TABLE "ServiceRequest" (
    "id" TEXT NOT NULL,
    "requestNo" TEXT NOT NULL,
    "customerId" TEXT,
    "orderId" TEXT,
    "channel" "RequestChannel" NOT NULL,
    "line" "RequestLine" NOT NULL DEFAULT 'SUPPORT',
    "assigneeId" TEXT,
    "state" "RequestState" NOT NULL DEFAULT 'OPEN',
    "stateAt" TIMESTAMP(3) NOT NULL,
    "subject" TEXT NOT NULL,
    "contactName" TEXT NOT NULL DEFAULT '',
    "contactEmail" TEXT NOT NULL DEFAULT '',
    "contactPhone" TEXT NOT NULL DEFAULT '',
    "openedAt" TIMESTAMP(3) NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "resolution" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ServiceRequest_requestNo_key" ON "ServiceRequest"("requestNo");
CREATE INDEX "ServiceRequest_state_line_lastAt_idx" ON "ServiceRequest"("state", "line", "lastAt");
CREATE INDEX "ServiceRequest_customerId_idx" ON "ServiceRequest"("customerId");
CREATE INDEX "ServiceRequest_orderId_idx" ON "ServiceRequest"("orderId");
CREATE INDEX "ServiceRequest_assigneeId_state_idx" ON "ServiceRequest"("assigneeId", "state");
CREATE INDEX "ServiceRequest_contactEmail_idx" ON "ServiceRequest"("contactEmail");

ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- An order belongs to a customer, so a request about one has a customer; and closed means closed at some time.
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_order_check" CHECK ("orderId" IS NULL OR "customerId" IS NOT NULL);
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_closed_check" CHECK (("state" = 'CLOSED') = ("closedAt" IS NOT NULL));

CREATE TABLE "IgnoredSender" (
    "address" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IgnoredSender_pkey" PRIMARY KEY ("address")
);

ALTER TABLE "EmailAccount" ADD COLUMN "supportAddress" TEXT;

ALTER TABLE "Activity" ADD COLUMN "requestId" TEXT,
ALTER COLUMN "customerId" DROP NOT NULL;
CREATE INDEX "Activity_requestId_occurredAt_idx" ON "Activity"("requestId", "occurredAt");
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_belongs_check" CHECK ("customerId" IS NOT NULL OR ("requestId" IS NOT NULL AND "orderId" IS NULL));

ALTER TABLE "EmailMessage" ADD COLUMN "requestId" TEXT,
ADD COLUMN "viaWebsite" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "customerId" DROP NOT NULL;
CREATE INDEX "EmailMessage_requestId_sentAt_idx" ON "EmailMessage"("requestId", "sentAt");
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_belongs_check" CHECK ("customerId" IS NOT NULL OR ("requestId" IS NOT NULL AND "orderId" IS NULL));
