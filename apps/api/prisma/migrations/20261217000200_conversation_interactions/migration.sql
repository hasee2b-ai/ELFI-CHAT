ALTER TABLE "Message"
ADD COLUMN "inherited" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "inheritedReasoningEffort" "ReasoningEffort";

ALTER TABLE "Message" ADD CONSTRAINT "Message_inherited_assistant_check"
CHECK (("inherited" AND "role" = 'ASSISTANT') OR
       (NOT "inherited" AND "inheritedReasoningEffort" IS NULL));
