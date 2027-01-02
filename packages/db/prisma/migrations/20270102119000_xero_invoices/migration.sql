-- The invoices of the CRM in the company's accounts in Xero: the organisation that is connected,
-- with what was chosen for it, and for each invoice whether it is to be there and how far that is.
-- This only adds two tables. Nothing is connected by it, and no invoice goes anywhere.
CREATE TABLE "XeroConnection" (
    "id" TEXT NOT NULL DEFAULT 'xero',
    "tenantId" TEXT NOT NULL,
    "tenantName" TEXT NOT NULL,
    "connectionId" TEXT,
    "shortCode" TEXT NOT NULL DEFAULT '',
    "currency" TEXT NOT NULL DEFAULT '',
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "refreshTokenEnc" TEXT,
    "accessTokenEnc" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "renewedAt" TIMESTAMP(3),
    "connectedAt" TIMESTAMP(3) NOT NULL,
    "connectedById" TEXT,
    "needsReconnect" BOOLEAN NOT NULL DEFAULT false,
    "lastOkAt" TIMESTAMP(3),
    "lastError" TEXT,
    "pausedUntil" TIMESTAMP(3),
    "accounts" JSONB NOT NULL DEFAULT '[]',
    "taxRates" JSONB NOT NULL DEFAULT '[]',
    "listsReadAt" TIMESTAMP(3),
    "statusesReadAt" TIMESTAMP(3),
    "saleAccount" TEXT NOT NULL DEFAULT '',
    "saleTaxType" TEXT NOT NULL DEFAULT '',
    "rebateAccount" TEXT NOT NULL DEFAULT '',
    "rebateTaxType" TEXT NOT NULL DEFAULT '',
    "arriveAs" TEXT NOT NULL DEFAULT 'DRAFT',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "XeroConnection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "XeroInvoice" (
    "invoiceId" TEXT NOT NULL,
    "want" TEXT NOT NULL DEFAULT 'PRESENT',
    "state" TEXT NOT NULL DEFAULT 'WAITING',
    "tenantId" TEXT,
    "xeroInvoiceId" TEXT,
    "xeroNumber" TEXT NOT NULL DEFAULT '',
    "xeroStatus" TEXT NOT NULL DEFAULT '',
    "contactId" TEXT,
    "calledAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "problem" TEXT NOT NULL DEFAULT '',
    "doneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "XeroInvoice_pkey" PRIMARY KEY ("invoiceId")
);

CREATE INDEX "XeroInvoice_state_nextAttemptAt_idx" ON "XeroInvoice"("state", "nextAttemptAt");

ALTER TABLE "XeroInvoice" ADD CONSTRAINT "XeroInvoice_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
