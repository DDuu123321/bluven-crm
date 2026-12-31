-- Every step that moves an order can be taken back. Two of them change things elsewhere that
-- nothing else remembers: marking a job done, and cancelling an order. What such a step moved is
-- kept on the order from now on, so that taking it back puts it where it was: the purchase order
-- lines it sent to stock, what the job's lines took from stock, the tasks it closed and the
-- submission it took out of operations' inbox.
--
-- Empty for every order there is today. One of them that is taken back gets its state back, and
-- what the step moved stays where it is now.
ALTER TABLE "Order" ADD COLUMN "undo" JSONB;
