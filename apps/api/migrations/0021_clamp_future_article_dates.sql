-- Articles dated in the future stay at the top of every list. New ones are
-- stored with their fetch time instead; give the existing ones the same date.
UPDATE articles SET published_at = fetched_at
WHERE published_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
