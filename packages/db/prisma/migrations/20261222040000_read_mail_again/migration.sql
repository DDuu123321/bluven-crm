-- Until now the CRM asked Zoho for each folder's list in a way Zoho answers with nothing, so no
-- incoming mail was ever seen. Progress noted from such an answer must not be carried on from:
-- every mailbox is read again from the day it goes back to ("syncFrom"). Mail already held is
-- recognised and not stored twice.
UPDATE "EmailAccount" SET "cursors" = '{}';
