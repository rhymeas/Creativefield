-- Saved styles train once: an element keeps app-owned settings, today a style's trained LoRA key
-- ({"styleLora":{"key":"...","workerId":"..."}}), so later uses load the LoRA instead of training again.
ALTER TABLE elements ADD COLUMN settings jsonb NOT NULL DEFAULT '{}';
