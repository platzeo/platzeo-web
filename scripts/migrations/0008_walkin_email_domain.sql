-- Migrate legacy walk-in guest emails from walkin+<ts>@platzeo.local
-- to <ts>@walkin.platzeo.de to match the new scheme.
UPDATE guests
SET email = regexp_replace(email, '^walkin\+(.+)@platzeo\.local$', '\1@walkin.platzeo.de')
WHERE email LIKE 'walkin+%@platzeo.local';
