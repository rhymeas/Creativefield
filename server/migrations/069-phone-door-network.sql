-- The network Use on my phone was turned on in (server/lan-address.ts): the door stays closed on any other one.
ALTER TABLE phone_door ADD COLUMN network jsonb;
